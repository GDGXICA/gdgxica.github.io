import * as admin from "firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { GITHUB_TOKEN } from "../config";
import {
  readPublishedEvent,
  type PublishedEvent,
} from "../services/credentialConfig";
import {
  deleteStoredImages,
  listCredentialImages,
  type StoredCredentialImages,
} from "../services/credentialStorage";
import { writeAuditLog } from "../utils/audit";

const DAY_MS = 24 * 60 * 60 * 1000;
export const CREDENTIAL_IMAGE_RETENTION_DAYS = 90;
const PURGE_AFTER_DAYS = CREDENTIAL_IMAGE_RETENTION_DAYS - 1;
const LATE_UPLOAD_GRACE_DAYS = 2;
const CONCURRENCY = 10;

type SkipReason =
  | "event_unavailable"
  | "event_not_found"
  | "event_without_date"
  | "images_newer_than_event";

interface PurgeDeps {
  now: number;
  readEvent: (slug: string) => Promise<PublishedEvent | null>;
}

export function isPurgeDue(endsAt: number, now: number): boolean {
  return now >= endsAt + PURGE_AFTER_DAYS * DAY_MS;
}

function hasImagesNewerThanEvent(
  endsAt: number,
  credentials: StoredCredentialImages[]
): boolean {
  const latest = endsAt + LATE_UPLOAD_GRACE_DAYS * DAY_MS;
  return credentials.some(({ newestAt }) => newestAt > latest);
}

async function auditSkipped(
  slug: string,
  skipped: SkipReason,
  pending: number
): Promise<void> {
  await writeAuditLog({
    action: "credential.images_purge",
    performedBy: "system",
    targetId: slug,
    targetType: "event",
    outcome: "failure",
    severity: "warning",
    details: { skipped, pending },
  });
}

async function resolveEventEnd(
  slug: string,
  readEvent: PurgeDeps["readEvent"]
): Promise<{ endsAt: number } | { skipped: SkipReason }> {
  let event: PublishedEvent | null;
  try {
    event = await readEvent(slug);
  } catch (err) {
    logger.error("credential.images_purge.event_unavailable", { slug, err });
    return { skipped: "event_unavailable" };
  }
  if (!event) return { skipped: "event_not_found" };
  if (event.endsAt === null) return { skipped: "event_without_date" };
  return { endsAt: event.endsAt };
}

async function clearImageReferences(
  slug: string,
  credentialId: string
): Promise<void> {
  const db = admin.firestore();
  const ref = db.doc(`events/${slug}/credentials/${credentialId}`);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const status = snap.data()?.photoStatus;
    const hadPhoto = status === "pending_review" || status === "approved";
    tx.update(ref, {
      photoPath: null,
      credentialImagePath: null,
      ...(hadPhoto
        ? { photoStatus: "removed", photoRemovedReason: "retention" }
        : {}),
      updatedAt: FieldValue.serverTimestamp(),
    });
  });
}

async function purgeCredential(
  slug: string,
  credential: StoredCredentialImages
): Promise<boolean> {
  try {
    await deleteStoredImages(credential.paths);
    await clearImageReferences(slug, credential.credentialId);
    return true;
  } catch (err) {
    logger.error("credential.images_purge.failed", {
      slug,
      credentialId: credential.credentialId,
      err,
    });
    return false;
  }
}

async function purgeEvent(
  slug: string,
  credentials: StoredCredentialImages[]
): Promise<void> {
  let failed = 0;
  let files = 0;
  for (let i = 0; i < credentials.length; i += CONCURRENCY) {
    const batch = credentials.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      batch.map((credential) => purgeCredential(slug, credential))
    );
    results.forEach((ok, index) => {
      if (ok) files += batch[index].paths.length;
      else failed++;
    });
  }
  await writeAuditLog({
    action: "credential.images_purge",
    performedBy: "system",
    targetId: slug,
    targetType: "event",
    ...(failed > 0
      ? { outcome: "failure" as const, severity: "warning" as const }
      : {}),
    details: { purged: credentials.length - failed, files, failed },
  });
}

export async function runCredentialImagePurge({
  now,
  readEvent,
}: PurgeDeps): Promise<void> {
  const byEvent = await listCredentialImages();
  for (const [slug, credentials] of byEvent) {
    const event = await resolveEventEnd(slug, readEvent);
    if ("skipped" in event) {
      await auditSkipped(slug, event.skipped, credentials.length);
      continue;
    }
    if (!isPurgeDue(event.endsAt, now)) continue;
    if (hasImagesNewerThanEvent(event.endsAt, credentials)) {
      await auditSkipped(slug, "images_newer_than_event", credentials.length);
      continue;
    }
    await purgeEvent(slug, credentials);
  }
}

export const purgeCredentialImages = onSchedule(
  {
    schedule: "30 4 * * *",
    timeZone: "America/Lima",
    secrets: [GITHUB_TOKEN],
    timeoutSeconds: 540,
    memory: "512MiB",
  },
  () =>
    runCredentialImagePurge({ now: Date.now(), readEvent: readPublishedEvent })
);
