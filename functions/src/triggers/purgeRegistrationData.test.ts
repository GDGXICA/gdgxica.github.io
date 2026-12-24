import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  audit: vi.fn(),
  options: [] as { schedule?: string; secrets?: unknown[] }[],
}));

vi.mock("firebase-admin", async () => {
  const fake = await import("../testing/fakeFirestore");
  return { firestore: () => fake.currentDb };
});
vi.mock("firebase-admin/firestore", async () => {
  const fake = await import("../testing/fakeFirestore");
  return { FieldValue: fake.FakeFieldValue, Timestamp: fake.FakeTimestamp };
});
vi.mock("firebase-functions", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("firebase-functions/params", () => ({
  defineSecret: (name: string) => ({ name, value: () => "" }),
}));
vi.mock("firebase-functions/v2/scheduler", () => ({
  onSchedule: (opts: (typeof h.options)[number], fn: unknown) => {
    h.options.push(opts);
    return fn;
  },
}));
vi.mock("../utils/audit", () => ({ writeAuditLog: h.audit }));

import {
  FakeTimestamp,
  resetFakeFirestore,
  type FakeFirestore,
} from "../testing/fakeFirestore";
import type { PublishedEvent } from "../services/credentialConfig";
import { runRegistrationDataPurge } from "./purgeRegistrationData";

const DAY = 24 * 60 * 60 * 1000;
const ENDS_AT = Date.parse("2026-11-28T18:30:00Z");
const CREDENTIAL = "events/devfest/credentials/c1";
const BEVY = "events/devfest/roster/t1";
const MANUAL = "events/devfest/roster/m1";
const PLAIN = "events/devfest/roster/t2";

let db: FakeFirestore;

const event = (endsAt: number | null) => ({ endsAt }) as PublishedEvent;
const at = (days: number) => new FakeTimestamp(ENDS_AT + days * DAY);

function run(
  days: number,
  readEvent: (slug: string) => Promise<PublishedEvent | null> = async () =>
    event(ENDS_AT)
) {
  return runRegistrationDataPurge({
    now: ENDS_AT + days * DAY,
    listEventSlugs: async () => ["devfest"],
    readEvent,
  });
}

const person = {
  firstName: "Ana",
  lastName: "Quispe",
  email: "ana@example.com",
  ticketNumber: "GOOG1",
};
const identity = {
  dni: "12345678",
  dniNormalized: "12345678",
  searchTokens: ["ana", "quispe", "12345678"],
};

beforeEach(() => {
  db = resetFakeFirestore();
  h.audit.mockReset();
  db.seed(CREDENTIAL, { ...person, ...identity }, at(-10));
  db.seed(
    BEVY,
    {
      ...person,
      ...identity,
      credentialId: "c1",
      checkedIn: true,
      importedAt: at(300),
    },
    at(-1)
  );
  db.seed(MANUAL, { ...person, ...identity, source: "manual" }, at(0));
  db.seed(PLAIN, { ...person, searchTokens: ["ana"] }, at(-1));
});

describe("runRegistrationDataPurge", () => {
  it("keeps everything until the day before the promised year", async () => {
    await run(363);
    expect(db.get(CREDENTIAL)).toBeDefined();
    expect(db.get(BEVY)).toMatchObject(identity);
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("deletes the credentials and every copy of the DNI", async () => {
    await run(364);
    expect(db.get(CREDENTIAL)).toBeUndefined();
    for (const path of [BEVY, MANUAL]) {
      expect(db.get(path)).toMatchObject({
        dni: null,
        dniNormalized: null,
        credentialId: null,
      });
      expect(JSON.stringify(db.get(path))).not.toContain("12345678");
    }
    expect(h.audit).toHaveBeenCalledTimes(1);
    expect(h.audit).toHaveBeenCalledWith({
      action: "credential.data_purge",
      performedBy: "system",
      targetId: "devfest",
      targetType: "event",
      details: { credentials: 1, roster: 2, failed: 0 },
    });
  });

  it("keeps the attendance record searchable", async () => {
    await run(364);
    const row = db.get(BEVY)!;
    expect(row).toMatchObject({ ...person, checkedIn: true });
    expect(row.searchTokens).toEqual(
      expect.arrayContaining(["ana", "quispe", "goog1"])
    );
    expect(db.get(PLAIN)).toMatchObject({ searchTokens: ["ana"] });
  });

  it("does nothing on a second run", async () => {
    await run(364);
    h.audit.mockReset();
    const readEvent = vi.fn(async () => event(ENDS_AT));
    await run(365, readEvent);
    expect(h.audit).not.toHaveBeenCalled();
    expect(readEvent).not.toHaveBeenCalled();
  });

  it.each([
    ["event_not_found", async () => null],
    ["event_without_date", async () => event(null)],
    [
      "event_unavailable",
      async () => {
        throw new Error("github down");
      },
    ],
  ])("deletes nothing and warns on %s", async (skipped, readEvent) => {
    await run(400, readEvent);
    expect(db.get(CREDENTIAL)).toBeDefined();
    expect(db.get(BEVY)).toMatchObject(identity);
    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: "failure",
        severity: "warning",
        details: { skipped },
      })
    );
  });

  it("keeps records written long after the event, a sign of a wrong date", async () => {
    const wrongYear = event(ENDS_AT - 365 * DAY);
    await run(0, async () => wrongYear);
    expect(db.get(CREDENTIAL)).toBeDefined();
    expect(db.get(BEVY)).toMatchObject(identity);
    expect(h.audit).toHaveBeenCalledTimes(1);
    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: "warning",
        details: { skipped: "records_after_event", pending: 3 },
      })
    );
  });

  it("holds a late record until it is a year old, without blocking the rest", async () => {
    const LATE = "events/devfest/credentials/late";
    db.seed(LATE, { ...person, ...identity }, at(90));
    await run(364);
    expect(db.get(LATE)).toBeDefined();
    expect(db.get(CREDENTIAL)).toBeUndefined();
    await run(90 + 363);
    expect(db.get(LATE)).toBeDefined();
    await run(90 + 364);
    expect(db.get(LATE)).toBeUndefined();
  });

  it("reports what could not be deleted", async () => {
    const write = db.write.bind(db);
    vi.spyOn(db, "write").mockImplementation((path, data, mode) => {
      if (path === BEVY) throw new Error("firestore down");
      write(path, data, mode);
    });
    await run(364);
    expect(db.get(BEVY)).toMatchObject(identity);
    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: "failure",
        severity: "warning",
        details: { credentials: 1, roster: 1, failed: 1 },
      })
    );
  });

  it("runs daily with access to the event data", () => {
    expect(h.options).toContainEqual(
      expect.objectContaining({ schedule: "0 5 * * *" })
    );
  });
});
