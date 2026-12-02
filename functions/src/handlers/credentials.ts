import { Request, Response } from "express";
import { createHash } from "node:crypto";
import * as admin from "firebase-admin";
import { logger } from "firebase-functions";
import { FieldValue } from "firebase-admin/firestore";
import { writeAuditLog } from "../utils/audit";
import { singleLineHeader } from "../utils/headers";
import {
  EventDataUnavailable,
  readPublishedEvent,
} from "../services/credentialConfig";
import { AuthenticatedRequest } from "../middleware/auth";
import { safeError } from "../middleware/validate";
import {
  MASCOT_IDS,
  MASCOT_IDS_V1,
  letterForSequence,
  mascotForCredentialId,
} from "../services/credentialSequence";
import {
  buildCredentialSearchTokens,
  normalizeDni,
} from "../services/credentialSearch";
import {
  reconcile,
  type ReconcileAttendee,
  type ReconcileCredential,
} from "../services/credentialReconcile";
import {
  decodeJpegDataUrl,
  deleteCredentialImages,
  saveCredentialImages,
} from "../services/credentialStorage";
import type {
  CredentialCreateInput,
  CredentialImageInput,
  CredentialBevyStatusInput,
  CredentialPhotoModerationInput,
  CredentialReminderInput,
} from "../schemas/credentials";

// Decoded-byte ceilings matching the character caps in the Zod schema.
// The schema bounds the string it receives; these bound the bytes it
// decodes to, which is what actually reaches the bucket.
const MAX_PHOTO_BYTES = 230_000;
const MAX_CREDENTIAL_BYTES = 480_000;

/**
 * Thrown inside the credential transaction when the event's cap is full.
 *
 * A sentinel rather than a plain Error so the catch below can tell "we are
 * full" (a 409 the attendee can act on) apart from a genuine failure (a
 * 500 they cannot).
 */
class CredentialCapReached extends Error {
  constructor(readonly cap: number) {
    super("credential cap reached");
  }
}

class CredentialSubmissionConflict extends Error {
  constructor() {
    super("credential submission id conflict");
  }
}

/**
 * POST /api/events/:slug/credentials
 *
 * Public. Auth is any Firebase ID token, anonymous included, exactly as
 * with the mini-game join endpoint — the browser calls
 * signInAnonymouslyIfNeeded() first and requireAuth() skips the Firestore
 * role read.
 *
 * Idempotent for a single submit attempt through `submissionId`. A deliberate
 * regeneration gets a new id, so duplicate DNIs remain storable and visible
 * to the reconciliation panel without a lost HTTP response creating a second
 * record or consuming another group sequence.
 */
export async function createCredential(req: Request, res: Response) {
  try {
    const slug = req.params.slug as string;
    const user = (req as AuthenticatedRequest).user;
    const body = req.body as CredentialCreateInput;

    // This route takes anonymous callers and sends mail, so it only works
    // for an event that publishes itself as accepting registrations.
    const event = await readPublishedEvent(slug);
    if (!event?.credential.enabled) {
      res.status(403).json({
        success: false,
        error: "El registro de credenciales no está abierto para este evento.",
      });
      return;
    }
    const { groupLetters: letters, maxCredentials } = event.credential;

    const db = admin.firestore();
    const eventRef = db.collection("events").doc(slug);

    // Decode before the transaction so a malformed image is rejected
    // without burning a sequence number. We only verify the container's
    // magic bytes — nothing decodes the image itself.
    const photo = decodeJpegDataUrl(body.photoDataUrl, MAX_PHOTO_BYTES);
    const credentialImage = decodeJpegDataUrl(
      body.credentialImageDataUrl,
      MAX_CREDENTIAL_BYTES
    );

    if (body.avatarKind === "photo" && !photo) {
      res.status(400).json({
        success: false,
        error: "No pudimos procesar la foto. Intenta con otra imagen.",
      });
      return;
    }

    const counterRef = eventRef.collection("credentialMeta").doc("counters");
    const credentialRef = eventRef
      .collection("credentials")
      .doc(body.submissionId);
    const submissionFingerprint = fingerprintSubmission(body);

    // The sequence number must be readable in the same write that stamps
    // it onto the credential, so a transaction is structurally required.
    // FieldValue.increment() is atomic but returns nothing, and a sharded
    // counter cannot produce the gapless sequence "first 100" needs.
    // Contention is a non-issue at event scale: Firestore sustains ~1
    // write/s per document and max_participants is in the hundreds.
    let sequenceNumber = 0;
    let groupLetter = letters[0] ?? "A";
    let created = false;
    let existingPhotoPath: string | null = null;
    let photoTakenDown = false;

    await db.runTransaction(async (tx) => {
      const existingSnap = await tx.get(credentialRef);
      if (existingSnap.exists) {
        const existing = existingSnap.data() ?? {};
        if (
          existing.createdByUid !== user.uid ||
          existing.submissionFingerprint !== submissionFingerprint
        ) {
          throw new CredentialSubmissionConflict();
        }
        sequenceNumber = Number(existing.sequenceNumber) || 0;
        groupLetter = String(existing.groupLetter || letters[0] || "A");
        existingPhotoPath = (existing.photoPath as string | null) ?? null;
        photoTakenDown = existing.photoStatus === "removed";
        return;
      }

      const counterSnap = await tx.get(counterRef);
      const next =
        ((counterSnap.data()?.nextSequence as number | undefined) ?? 0) + 1;

      // Checked HERE rather than before the transaction because the
      // counter is already being read under the same lock. A pre-flight
      // read would let two concurrent requests both pass the check and
      // overshoot the cap.
      if (maxCredentials !== undefined && next > maxCredentials) {
        throw new CredentialCapReached(maxCredentials);
      }

      sequenceNumber = next;
      groupLetter = letterForSequence(next, letters);
      created = true;

      tx.set(counterRef, { nextSequence: next }, { merge: true });
      tx.create(credentialRef, {
        submissionId: body.submissionId,
        submissionFingerprint,
        dni: body.dni,
        dniNormalized: normalizeDni(body.dni),
        firstName: body.firstName,
        lastName: body.lastName,
        email: body.email,
        githubUsername: body.githubUsername,
        company: body.company,

        heardAbout: body.heardAbout,
        heardAboutOther: body.heardAboutOther,
        yearsExperience: body.yearsExperience,
        googleToolsLevel: body.googleToolsLevel,

        consentGdgTerms: body.consentGdgTerms,
        consentGooglePrivacy: body.consentGooglePrivacy,
        consentCodeOfConduct: body.consentCodeOfConduct,
        consentDataProcessing: body.consentDataProcessing,
        consentAgeAttested: body.consentAgeAttested,
        consentPolicyVersion: body.consentPolicyVersion,
        consentAt: FieldValue.serverTimestamp(),
        // From the REQUEST HEADER, never the body. A consent record whose
        // provenance the client supplied is worthless as evidence.
        consentUserAgent: singleLineHeader(req.get("user-agent")),

        sequenceNumber: next,
        groupLetter,
        avatarKind: body.avatarKind,
        mascotId: body.mascotId,

        photoStatus: photo ? "pending_review" : "none",
        photoPath: null,
        credentialImagePath: null,
        photoBytes: photo ? photo.length : null,
        photoUploadedAt: photo ? FieldValue.serverTimestamp() : null,
        photoReviewedAt: null,
        photoReviewedBy: null,
        photoRemovedReason: null,

        emailStatus: "queued",
        emailTemplate: "credential",
        emailAttempts: 0,
        emailNextAttemptAt: FieldValue.serverTimestamp(),
        emailLastAttemptAt: null,
        emailSentAt: null,
        emailLastError: null,

        bevyStatus: "pending",
        bevyLoadedAt: null,
        bevyLoadedBy: null,
        bevyTicketNumber: null,
        bevyNote: null,

        flags: [],
        searchTokens: buildCredentialSearchTokens({
          firstName: body.firstName,
          lastName: body.lastName,
          email: body.email,
          dni: body.dni,
          githubUsername: body.githubUsername,
        }),
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        createdByUid: user.uid,
        source: "web",
        schemaVersion: 2,
      });
    });

    // Outside the transaction on purpose (see saveCredentialImages).
    // A replay still carries the original images, and a take-down empties
    // photoPath, so without this check it would put them back.
    if (
      !photoTakenDown &&
      ((photo && (created || !existingPhotoPath)) || credentialImage)
    ) {
      const paths = await saveCredentialImages(slug, credentialRef.id, {
        photo,
        credential: credentialImage,
      });
      if (paths.photoPath || paths.credentialImagePath) {
        await recordImagePaths(credentialRef, slug, {
          photoPath: paths.photoPath,
          credentialImagePath: paths.credentialImagePath,
        });
      }
    }

    // No DNI, name or email in the audit details: audit_log is readable by
    // a different set of eyes than the credentials collection, and the
    // document id is enough to trace the record.
    if (created) {
      await writeAuditLog(
        {
          action: "credential.create",
          performedBy: user.uid,
          targetId: credentialRef.id,
          targetType: "credential",
          details: {
            eventSlug: slug,
            sequenceNumber,
            groupLetter,
            avatarKind: body.avatarKind,
            hasPhoto: Boolean(photo),
          },
        },
        req
      );
    }

    res.json({
      success: true,
      data: {
        credentialId: credentialRef.id,
        sequenceNumber,
        groupLetter,
      },
    });
  } catch (err) {
    if (err instanceof CredentialCapReached) {
      res.status(409).json({
        success: false,
        error:
          "Ya se emitieron todas las credenciales disponibles para este " +
          "evento. Escríbenos si crees que es un error.",
      });
      return;
    }
    if (err instanceof EventDataUnavailable) {
      res.status(503).json({
        success: false,
        error:
          "No pudimos verificar el evento. Inténtalo de nuevo en unos minutos.",
      });
      return;
    }
    if (err instanceof CredentialSubmissionConflict) {
      res.status(409).json({
        success: false,
        error:
          "Los datos cambiaron durante el envío. Revisa el formulario e inténtalo de nuevo.",
      });
      return;
    }
    logger.error("credential.create.failed", {
      eventSlug: req.params.slug,
      requestId: req.auditContext?.requestId,
      stage: "create",
      err,
    });
    res.status(500).json({ success: false, error: safeError(err) });
  }
}

/**
 * Records uploaded images, unless the photo was taken down while they were
 * uploading. The check and the write share a transaction; a take-down that
 * got in first means the objects just written have to go too.
 */
async function recordImagePaths(
  ref: admin.firestore.DocumentReference,
  slug: string,
  paths: Record<string, string | null>
): Promise<boolean> {
  const kept = await admin.firestore().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.data()?.photoStatus === "removed") return false;
    tx.update(ref, { ...paths, updatedAt: FieldValue.serverTimestamp() });
    return true;
  });
  if (!kept) await deleteCredentialImages(slug, ref.id);
  return kept;
}

function respondPhotoRemoved(res: Response) {
  res.status(409).json({
    success: false,
    error: "La foto de esta credencial fue retirada.",
  });
}

function fingerprintSubmission(body: CredentialCreateInput): string {
  return createHash("sha256")
    .update(JSON.stringify({ ...body, submissionId: undefined }))
    .digest("hex");
}

/**
 * PATCH /api/events/:slug/credentials/:id/image
 *
 * Public, on the same anonymous token as create.
 *
 * Exists because the group letter derives from a server-assigned sequence
 * number: the client cannot render the final card until create returns,
 * so the card is attached in a second step rather than baked in
 * beforehand. Without this, the stored and emailed copy carries a
 * placeholder where the letter belongs.
 *
 * Pinned to the anonymous UID that created the record, so one visitor
 * cannot overwrite another's card even knowing the document id.
 */
export async function attachCredentialImage(req: Request, res: Response) {
  try {
    const { slug, id } = req.params as { slug: string; id: string };
    const user = (req as AuthenticatedRequest).user;
    const body = req.body as CredentialImageInput;

    const ref = admin
      .firestore()
      .collection("events")
      .doc(slug)
      .collection("credentials")
      .doc(id);

    const snap = await ref.get();
    if (!snap.exists) {
      res
        .status(404)
        .json({ success: false, error: "Credencial no encontrada" });
      return;
    }

    if (snap.data()?.createdByUid !== user.uid) {
      res.status(403).json({ success: false, error: "No autorizado" });
      return;
    }

    // The card is composed from the photo, so it stays down with it.
    if (snap.data()?.photoStatus === "removed") {
      respondPhotoRemoved(res);
      return;
    }

    const image = decodeJpegDataUrl(
      body.credentialImageDataUrl,
      MAX_CREDENTIAL_BYTES
    );
    if (!image) {
      res
        .status(400)
        .json({ success: false, error: "No pudimos procesar la imagen" });
      return;
    }

    const paths = await saveCredentialImages(slug, id, { credential: image });
    if (!paths.credentialImagePath) {
      res
        .status(500)
        .json({ success: false, error: "No pudimos guardar la imagen" });
      return;
    }

    const kept = await recordImagePaths(ref, slug, {
      credentialImagePath: paths.credentialImagePath,
    });
    if (!kept) {
      respondPhotoRemoved(res);
      return;
    }

    // Endpoint público, sobre el mismo token anónimo que la creación, y escribe
    // bytes en Storage: es la única mutación pública que subía un archivo sin
    // dejar constancia. Sin DNI, nombre ni correo en los detalles, igual que
    // `credential.create` (ver el comentario de más arriba): `audit_log` lo lee
    // cualquiera con `audit:read`, que es más amplio que el permiso del roster.
    await writeAuditLog(
      {
        action: "credential.image",
        performedBy: user.uid,
        targetId: id,
        targetType: "credential",
        details: { slug, bytes: image.byteLength },
      },
      req
    );

    res.json({ success: true, data: { id } });
  } catch (err) {
    res.status(500).json({ success: false, error: safeError(err) });
  }
}

/**
 * PATCH /api/events/:slug/credentials/:id/bevy
 *
 * Records where a record stands in the manual load into Bevy. This is the
 * reconciliation ledger that keeps the transcription from being a silent
 * black hole: "pendiente" is the panel's headline metric precisely so a
 * pile of unloaded registrations cannot go unnoticed.
 */
export async function setBevyStatus(req: Request, res: Response) {
  try {
    const { slug, id } = req.params as { slug: string; id: string };
    const user = (req as AuthenticatedRequest).user;
    const body = req.body as CredentialBevyStatusInput;

    const ref = credentialRef(slug, id);
    const snap = await ref.get();
    if (!snap.exists) {
      res
        .status(404)
        .json({ success: false, error: "Credencial no encontrada" });
      return;
    }

    const loaded = body.status === "loaded";
    await ref.update({
      bevyStatus: body.status,
      bevyTicketNumber: body.ticketNumber,
      bevyNote: body.note,
      // Attribution only for a positive claim; clearing the status back to
      // pending should not leave a stale "loaded by" behind.
      bevyLoadedAt: loaded ? FieldValue.serverTimestamp() : null,
      bevyLoadedBy: loaded ? user.uid : null,
      updatedAt: FieldValue.serverTimestamp(),
    });

    await writeAuditLog(
      {
        action: "credential.bevy_status",
        performedBy: user.uid,
        targetId: id,
        targetType: "credential",
        details: { eventSlug: slug, status: body.status },
      },
      req
    );

    res.json({ success: true, data: { id, status: body.status } });
  } catch (err) {
    res.status(500).json({ success: false, error: safeError(err) });
  }
}

/**
 * PATCH /api/events/:slug/credentials/:id/photo
 *
 * Photo moderation is REACTIVE take-down, not pre-publication gating. The
 * credential is composed on the attendee's device and downloaded before
 * anything is submitted, so a bad photo already exists on their phone no
 * matter what we do here. What this controls is what GDG ICA stores and
 * what GDG ICA re-sends — which is the part we are actually responsible
 * for, and what the privacy policy promises.
 */
export async function moderatePhoto(req: Request, res: Response) {
  try {
    const { slug, id } = req.params as { slug: string; id: string };
    const user = (req as AuthenticatedRequest).user;
    const body = req.body as CredentialPhotoModerationInput;

    const ref = credentialRef(slug, id);
    const snap = await ref.get();
    if (!snap.exists) {
      res
        .status(404)
        .json({ success: false, error: "Credencial no encontrada" });
      return;
    }

    if (body.action === "approve") {
      await ref.update({
        photoStatus: "approved",
        photoReviewedAt: FieldValue.serverTimestamp(),
        photoReviewedBy: user.uid,
        updatedAt: FieldValue.serverTimestamp(),
      });
    } else {
      // Delete the objects first: if the status flip succeeded and the
      // delete did not, the panel would show a moderated record while the
      // image stayed readable.
      await deleteCredentialImages(slug, id);
      await ref.update({
        photoStatus: "removed",
        photoPath: null,
        credentialImagePath: null,
        photoRemovedReason: body.reason,
        photoReviewedAt: FieldValue.serverTimestamp(),
        photoReviewedBy: user.uid,
        // Swap to a deterministic mascot so the attendee is shown the same
        // replacement every time, and re-queue the notification.
        avatarKind: "mascot",
        mascotId: mascotForCredentialId(
          id,
          Number(snap.data()?.schemaVersion) >= 2 ? MASCOT_IDS : MASCOT_IDS_V1
        ),
        emailStatus: "queued",
        emailTemplate: "photo_removed",
        emailAttempts: 0,
        emailNextAttemptAt: FieldValue.serverTimestamp(),
        emailLastError: null,
        // bevyStatus is deliberately untouched: the registration data is
        // independent of the photo, and a take-down must not un-load
        // someone a volunteer already transcribed.
        updatedAt: FieldValue.serverTimestamp(),
      });
      // Catches an upload that landed after the first delete. Any later one
      // sees "removed" and deletes what it wrote (see recordImagePaths).
      await deleteCredentialImages(slug, id);
    }

    await writeAuditLog(
      {
        action: "credential.moderate_photo",
        performedBy: user.uid,
        targetId: id,
        targetType: "credential",
        details: { eventSlug: slug, action: body.action },
      },
      req
    );

    res.json({ success: true, data: { id, action: body.action } });
  } catch (err) {
    res.status(500).json({ success: false, error: safeError(err) });
  }
}

/**
 * POST /api/events/:slug/credentials/:id/email/retry
 *
 * Re-queues a credential the drain parked as `failed` after exhausting its
 * attempts. Resets the counter so the backoff ladder starts over.
 */
export async function retryEmail(req: Request, res: Response) {
  try {
    const { slug, id } = req.params as { slug: string; id: string };
    const user = (req as AuthenticatedRequest).user;

    const ref = credentialRef(slug, id);
    const snap = await ref.get();
    if (!snap.exists) {
      res
        .status(404)
        .json({ success: false, error: "Credencial no encontrada" });
      return;
    }

    // Only a parked send may be re-queued by hand. Re-queueing something
    // mid-flight would race the drain's lease and could double-send.
    if (snap.data()?.emailStatus !== "failed") {
      res.status(409).json({
        success: false,
        error: "Solo se puede reintentar un envío marcado como fallido",
      });
      return;
    }

    await ref.update({
      emailStatus: "queued",
      emailAttempts: 0,
      emailNextAttemptAt: FieldValue.serverTimestamp(),
      emailLastError: null,
      updatedAt: FieldValue.serverTimestamp(),
    });

    await writeAuditLog(
      {
        action: "credential.email_retry",
        performedBy: user.uid,
        targetId: id,
        targetType: "credential",
        details: { eventSlug: slug },
      },
      req
    );

    res.json({ success: true, data: { id } });
  } catch (err) {
    res.status(500).json({ success: false, error: safeError(err) });
  }
}

function credentialRef(slug: string, id: string) {
  return admin
    .firestore()
    .collection("events")
    .doc(slug)
    .collection("credentials")
    .doc(id);
}

// Firestore caps a WriteBatch at 500 operations; 400 leaves headroom, the
// same margin handlers/checkin.ts uses.
const REMINDER_BATCH_SIZE = 400;

// Reconciliation loads both collections into memory to cross-reference
// them, so it needs a ceiling. 5000 is far above any plausible event —
// devfest-2026 caps at 700 credentials — which is the point: it bounds the
// memory a runaway or mistargeted event could consume without ever
// truncating a real run.
const RECONCILE_READ_CAP = 5000;

/**
 * POST /api/events/:slug/credentials/reminders
 *
 * Re-queues the "you are not registered yet" email for a hand-picked set
 * of credentials.
 *
 * Manual rather than scheduled on purpose. `bevyStatus` only becomes
 * `loaded` when someone marks it or reconciliation matches it, so an
 * automatic sweep would email people who registered on the official panel
 * themselves. Telling someone they are not registered when they are is
 * worse than saying nothing: it costs trust and generates support.
 *
 * The ids come from the panel so the operator sends exactly the list they
 * previewed, and the handler re-checks each one so a stale tab cannot mail
 * somebody who was loaded in the meantime.
 */
export async function sendReminders(req: Request, res: Response) {
  try {
    const slug = req.params.slug as string;
    const user = (req as AuthenticatedRequest).user;
    const { credentialIds } = req.body as CredentialReminderInput;

    const db = admin.firestore();
    const base = db.collection("events").doc(slug).collection("credentials");

    // Deduped: the panel should not send repeats, but a repeated id would
    // otherwise put two operations on the same document in one batch,
    // which Firestore rejects outright.
    const ids = [...new Set(credentialIds)];
    const snaps = await db.getAll(...ids.map((id) => base.doc(id)));

    const eligible = snaps.filter((snap) => {
      const data = snap.data();
      if (!snap.exists || !data) return false;
      // Only people who are still missing from the official panel, and
      // only if we already managed to reach them once — re-queuing a send
      // that never succeeded belongs to the retry path, not here.
      return data.bevyStatus === "pending" && data.emailStatus === "sent";
    });

    let queued = 0;
    for (let i = 0; i < eligible.length; i += REMINDER_BATCH_SIZE) {
      const batch = db.batch();
      for (const snap of eligible.slice(i, i + REMINDER_BATCH_SIZE)) {
        batch.update(snap.ref, {
          emailStatus: "queued",
          emailTemplate: "reminder",
          // Reset so the backoff ladder starts clean; this is a fresh
          // message, not a retry of the credential email.
          emailAttempts: 0,
          emailNextAttemptAt: FieldValue.serverTimestamp(),
          emailLastError: null,
          updatedAt: FieldValue.serverTimestamp(),
        });
        queued++;
      }
      await batch.commit();
    }

    await writeAuditLog(
      {
        action: "credential.reminders",
        performedBy: user.uid,
        targetId: slug,
        targetType: "event",
        details: {
          requested: ids.length,
          queued,
          skipped: ids.length - queued,
        },
      },
      req
    );

    res.json({
      success: true,
      data: { queued, skipped: ids.length - queued },
    });
  } catch (err) {
    res.status(500).json({ success: false, error: safeError(err) });
  }
}

/**
 * POST /api/events/:slug/credentials/reconcile
 *
 * Cross-references the self-declared credentials with the Bevy roster and
 * writes the result to both sides.
 *
 * Two things depend on this:
 *
 * The DNI reaches the door. A matched roster row gets `dni` and
 * `credentialId` stamped on it, so at check-in a volunteer compares the
 * number on the document against the number on screen instead of eyeing a
 * name. That is the entire reason the DNI is collected.
 *
 * `pending` starts meaning what it says. Until now `bevyStatus` only moved
 * when a human clicked, so someone who registered on the official panel
 * themselves still looked pending — which made the panel's headline metric,
 * and any reminder built on it, wrong.
 *
 * Run it after each roster import. It is idempotent: rows already `loaded`
 * are left alone.
 */
export async function reconcileCredentials(req: Request, res: Response) {
  try {
    const slug = req.params.slug as string;
    const user = (req as AuthenticatedRequest).user;

    const db = admin.firestore();
    const eventRef = db.collection("events").doc(slug);

    const [credentialSnap, rosterSnap] = await Promise.all([
      eventRef.collection("credentials").limit(RECONCILE_READ_CAP).get(),
      eventRef.collection("roster").limit(RECONCILE_READ_CAP).get(),
    ]);

    // Truncation is announced rather than silent. A short reconciliation
    // that reports "matched: 300" reads exactly like a complete one, so
    // without this line a capped run would look like a finished run.
    if (
      credentialSnap.size === RECONCILE_READ_CAP ||
      rosterSnap.size === RECONCILE_READ_CAP
    ) {
      logger.warn("Reconciliation hit the read cap; results are partial", {
        eventSlug: slug,
        cap: RECONCILE_READ_CAP,
        credentials: credentialSnap.size,
        roster: rosterSnap.size,
      });
    }

    const credentials: ReconcileCredential[] = credentialSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        email: (data.email as string) ?? "",
        dni: (data.dni as string) ?? "",
        dniNormalized: (data.dniNormalized as string) ?? "",
        bevyStatus: (data.bevyStatus as string) ?? "pending",
      };
    });

    const attendees: ReconcileAttendee[] = rosterSnap.docs
      .filter((d) => d.data().source !== "manual")
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          email: (data.email as string) ?? "",
          ticketNumber: (data.ticketNumber as string) ?? "",
        };
      });

    const result = reconcile(credentials, attendees);

    // Two writes per match, so the batch ceiling is halved. Firestore caps
    // a WriteBatch at 500 operations.
    const MATCHES_PER_BATCH = 200;
    for (let i = 0; i < result.matches.length; i += MATCHES_PER_BATCH) {
      const batch = db.batch();
      for (const match of result.matches.slice(i, i + MATCHES_PER_BATCH)) {
        batch.update(
          eventRef.collection("credentials").doc(match.credentialId),
          {
            bevyStatus: "loaded",
            bevyTicketNumber: match.ticketNumber,
            bevyLoadedAt: FieldValue.serverTimestamp(),
            // Attributed to the person who ran the reconciliation, not left
            // blank: someone has to own the claim that this record is in the
            // official panel.
            bevyLoadedBy: user.uid,
            updatedAt: FieldValue.serverTimestamp(),
          }
        );

        // Stamped through the Admin SDK, which bypasses the rules. The
        // client-side `allow update` on roster is pinned to the check-in
        // fields by an affectedKeys() diff, so a volunteer still cannot
        // write these from the browser.
        batch.update(eventRef.collection("roster").doc(match.attendeeId), {
          dni: match.dni,
          dniNormalized: match.dniNormalized,
          credentialId: match.credentialId,
        });
      }
      await batch.commit();
    }

    await writeAuditLog(
      {
        action: "credential.reconcile",
        performedBy: user.uid,
        targetId: slug,
        targetType: "event",
        details: {
          credentials: credentials.length,
          roster: attendees.length,
          matched: result.matches.length,
          unmatchedCredentials: result.unmatchedCredentialIds.length,
          unmatchedRoster: result.unmatchedAttendeeIds.length,
          ambiguous: result.ambiguousEmails.length,
        },
      },
      req
    );

    res.json({
      success: true,
      data: {
        matched: result.matches.length,
        unmatchedCredentials: result.unmatchedCredentialIds.length,
        unmatchedRoster: result.unmatchedAttendeeIds.length,
        // Counted, not listed: the addresses themselves are PII and the
        // panel already holds the rows they belong to.
        ambiguous: result.ambiguousEmails.length,
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, error: safeError(err) });
  }
}
