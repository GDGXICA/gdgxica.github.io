import * as admin from "firebase-admin";
import { logger } from "firebase-functions";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { GITHUB_TOKEN } from "../config";
import {
  readPublishedEvent,
  type PublishedEvent,
} from "../services/credentialConfig";
import { buildSearchTokens } from "../services/nameMatch";
import { writeAuditLog } from "../utils/audit";
import { resolveEventEnd, type SkipReason } from "./purgeCredentialImages";

const DAY_MS = 24 * 60 * 60 * 1000;
export const REGISTRATION_RETENTION_DAYS = 365;
const PURGE_AFTER_DAYS = REGISTRATION_RETENTION_DAYS - 1;
const LATEST_PLAUSIBLE_DAYS = 60;
const CONCURRENCY = 20;

type Snapshot = FirebaseFirestore.QueryDocumentSnapshot;

interface PurgeDeps {
  now: number;
  listEventSlugs: () => Promise<string[]>;
  readEvent: (slug: string) => Promise<PublishedEvent | null>;
}

async function listEventSlugs(): Promise<string[]> {
  const refs = await admin.firestore().collection("events").listDocuments();
  return refs.map((ref) => ref.id);
}

function isDue(doc: Snapshot, endsAt: number, now: number): boolean {
  const createdAt = doc.createTime.toMillis();
  return (
    createdAt <= endsAt + LATEST_PLAUSIBLE_DAYS * DAY_MS ||
    now >= createdAt + PURGE_AFTER_DAYS * DAY_MS
  );
}

async function auditSkipped(
  slug: string,
  skipped: SkipReason | "records_after_event",
  pending?: number
): Promise<void> {
  await writeAuditLog({
    action: "credential.data_purge",
    performedBy: "system",
    targetId: slug,
    targetType: "event",
    outcome: "failure",
    severity: "warning",
    details: { skipped, ...(pending === undefined ? {} : { pending }) },
  });
}

async function applyToAll(
  slug: string,
  docs: Snapshot[],
  apply: (doc: Snapshot) => Promise<unknown>
): Promise<{ done: number; failed: number }> {
  let failed = 0;
  for (let i = 0; i < docs.length; i += CONCURRENCY) {
    const results = await Promise.allSettled(
      docs.slice(i, i + CONCURRENCY).map(apply)
    );
    for (const result of results) {
      if (result.status === "fulfilled") continue;
      failed++;
      logger.error("credential.data_purge.failed", {
        slug,
        err: result.reason,
      });
    }
  }
  return { done: docs.length - failed, failed };
}

function clearIdentityDocument(doc: Snapshot): Promise<unknown> {
  const data = doc.data();
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  return doc.ref.update({
    dni: null,
    dniNormalized: null,
    credentialId: null,
    searchTokens: buildSearchTokens({
      firstName: text(data.firstName),
      lastName: text(data.lastName),
      email: text(data.email),
      ticketNumber: text(data.ticketNumber),
    }),
  });
}

async function purgeEvent(
  slug: string,
  endsAt: number,
  now: number
): Promise<void> {
  const eventRef = admin.firestore().collection("events").doc(slug);
  const [credentials, roster] = await Promise.all([
    eventRef.collection("credentials").get(),
    eventRef.collection("roster").where("dni", ">", "").get(),
  ]);

  const due = (doc: Snapshot) => isDue(doc, endsAt, now);
  const dueCredentials = credentials.docs.filter(due);
  const dueRoster = roster.docs.filter(due);
  const suspicious =
    credentials.size + roster.size - dueCredentials.length - dueRoster.length;
  if (suspicious > 0) {
    await auditSkipped(slug, "records_after_event", suspicious);
  }
  if (dueCredentials.length + dueRoster.length === 0) return;

  const cleared = await applyToAll(slug, dueRoster, clearIdentityDocument);
  const deleted = await applyToAll(slug, dueCredentials, (doc) =>
    doc.ref.delete()
  );
  const failed = cleared.failed + deleted.failed;
  await writeAuditLog({
    action: "credential.data_purge",
    performedBy: "system",
    targetId: slug,
    targetType: "event",
    ...(failed > 0
      ? { outcome: "failure" as const, severity: "warning" as const }
      : {}),
    details: { credentials: deleted.done, roster: cleared.done, failed },
  });
}

async function holdsRegistrationData(slug: string): Promise<boolean> {
  const eventRef = admin.firestore().collection("events").doc(slug);
  const [credentials, roster] = await Promise.all([
    eventRef.collection("credentials").limit(1).get(),
    eventRef.collection("roster").where("dni", ">", "").limit(1).get(),
  ]);
  return !credentials.empty || !roster.empty;
}

export async function runRegistrationDataPurge(deps: PurgeDeps): Promise<void> {
  for (const slug of await deps.listEventSlugs()) {
    if (!(await holdsRegistrationData(slug))) continue;
    const event = await resolveEventEnd(slug, deps.readEvent);
    if ("skipped" in event) {
      await auditSkipped(slug, event.skipped);
      continue;
    }
    if (deps.now < event.endsAt + PURGE_AFTER_DAYS * DAY_MS) continue;
    await purgeEvent(slug, event.endsAt, deps.now);
  }
}

export const purgeRegistrationData = onSchedule(
  {
    schedule: "0 5 * * *",
    timeZone: "America/Lima",
    secrets: [GITHUB_TOKEN],
    timeoutSeconds: 540,
    memory: "512MiB",
  },
  () =>
    runRegistrationDataPurge({
      now: Date.now(),
      listEventSlugs,
      readEvent: readPublishedEvent,
    })
);
