import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  files: new Set<string>(),
  failing: new Set<string>(),
  createdAt: new Map<string, string | undefined>(),
  audit: vi.fn(),
  options: [] as { schedule?: string; secrets?: unknown[] }[],
}));

vi.mock("firebase-admin", async () => {
  const fake = await import("../testing/fakeFirestore");
  return {
    firestore: () => fake.currentDb,
    storage: () => ({
      bucket: () => ({
        getFiles: async ({ prefix }: { prefix: string }) => [
          [...h.files]
            .filter((name) => name.startsWith(prefix))
            .map((name) => ({
              name,
              metadata: {
                timeCreated: h.createdAt.has(name)
                  ? h.createdAt.get(name)
                  : "2026-11-20T15:00:00Z",
              },
            })),
        ],
        file: (name: string) => ({
          delete: async () => {
            if (h.failing.has(name)) throw new Error("storage down");
            h.files.delete(name);
          },
        }),
      }),
    }),
  };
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
  resetFakeFirestore,
  type FakeFirestore,
} from "../testing/fakeFirestore";
import type { PublishedEvent } from "../services/credentialConfig";
import { isPurgeDue, runCredentialImagePurge } from "./purgeCredentialImages";

const DAY = 24 * 60 * 60 * 1000;
const ENDS_AT = Date.parse("2026-11-28T18:30:00Z");
const PHOTO = "credentials/devfest/c1/photo.jpg";
const CARD = "credentials/devfest/c1/credential.jpg";
const DOC = "events/devfest/credentials/c1";

let db: FakeFirestore;

function event(endsAt: number | null): PublishedEvent {
  return {
    title: "DevFest",
    registrationUrl: null,
    endsAt,
    credential: {
      enabled: true,
      groupLetters: ["A"],
      maxCredentials: undefined,
    },
  };
}

function run(
  days: number,
  readEvent: (slug: string) => Promise<PublishedEvent | null> = async () =>
    event(ENDS_AT)
) {
  return runCredentialImagePurge({ now: ENDS_AT + days * DAY, readEvent });
}

beforeEach(() => {
  db = resetFakeFirestore();
  h.audit.mockReset();
  h.failing.clear();
  h.createdAt.clear();
  h.files = new Set([PHOTO, CARD]);
  db.seed(DOC, {
    firstName: "Ana",
    dni: "12345678",
    email: "ana@example.com",
    emailStatus: "sent",
    photoStatus: "approved",
    photoPath: PHOTO,
    credentialImagePath: CARD,
  });
});

describe("purgeCredentialImages", () => {
  it("espera hasta el día 89 para no pasar de los 90 prometidos", () => {
    expect(isPurgeDue(ENDS_AT, ENDS_AT + 89 * DAY - 1)).toBe(false);
    expect(isPurgeDue(ENDS_AT, ENDS_AT + 89 * DAY)).toBe(true);
  });

  it("corre a diario y declara el secreto que usa para leer el evento", () => {
    expect(h.options[0].schedule).toBe("30 4 * * *");
    expect(h.options[0].secrets).toEqual([
      expect.objectContaining({ name: "GITHUB_TOKEN" }),
    ]);
  });

  it("no toca nada antes del plazo", async () => {
    await run(88);
    expect(h.files.size).toBe(2);
    expect(db.get(DOC)?.photoStatus).toBe("approved");
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("borra las dos imágenes y conserva los datos de inscripción", async () => {
    await run(89);
    expect(h.files.size).toBe(0);
    expect(db.get(DOC)).toMatchObject({
      firstName: "Ana",
      dni: "12345678",
      email: "ana@example.com",
      emailStatus: "sent",
      photoStatus: "removed",
      photoRemovedReason: "retention",
      photoPath: null,
      credentialImagePath: null,
    });
    expect(h.audit).toHaveBeenCalledExactlyOnceWith({
      action: "credential.images_purge",
      performedBy: "system",
      targetId: "devfest",
      targetType: "event",
      details: { purged: 1, files: 2, failed: 0 },
    });
  });

  it("no marca foto retirada a quien usó un avatar", async () => {
    h.files = new Set([CARD]);
    db.seed(DOC, { photoStatus: "none", credentialImagePath: CARD });
    await run(89);
    expect(h.files.size).toBe(0);
    expect(db.get(DOC)?.photoStatus).toBe("none");
    expect(db.get(DOC)?.credentialImagePath).toBeNull();
  });

  it.each([
    ["event_not_found", async () => null],
    ["event_without_date", async () => event(null)],
    [
      "event_unavailable",
      async () => {
        throw new Error("GitHub caído");
      },
    ],
  ])("ante la duda no borra y avisa: %s", async (skipped, readEvent) => {
    await run(400, readEvent);
    expect(h.files.size).toBe(2);
    expect(db.get(DOC)?.photoPath).toBe(PHOTO);
    expect(h.audit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        outcome: "failure",
        severity: "warning",
        details: { skipped, pending: 1 },
      })
    );
  });

  it("no borra nada si la fecha del evento es anterior a sus imágenes", async () => {
    const wrongYear = ENDS_AT - 365 * DAY;
    await run(1, async () => event(wrongYear));
    expect(h.files.size).toBe(2);
    expect(db.get(DOC)?.photoStatus).toBe("approved");
    expect(h.audit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        severity: "warning",
        details: { skipped: "images_newer_than_event", pending: 1 },
      })
    );
  });

  it("una sola imagen posterior al evento detiene el borrado de todas", async () => {
    const late = "credentials/devfest/c9/credential.jpg";
    h.files.add(late);
    h.createdAt.set(late, new Date(ENDS_AT + 3 * DAY).toISOString());
    await run(400);
    expect(h.files.size).toBe(3);
  });

  it("admite las credenciales creadas durante el evento o justo después", async () => {
    h.createdAt.set(CARD, new Date(ENDS_AT + DAY).toISOString());
    await run(89);
    expect(h.files.size).toBe(0);
  });

  it("no borra si el almacenamiento no dice cuándo se subió la imagen", async () => {
    h.createdAt.set(PHOTO, undefined);
    await run(400);
    expect(h.files.size).toBe(2);
  });

  it("no marca como borrada una imagen que sigue ahí, y la reintenta", async () => {
    const other = "credentials/devfest/c2/credential.jpg";
    h.files.add(other);
    h.failing.add(PHOTO);

    await run(89);
    expect(h.files).toEqual(new Set([PHOTO]));
    expect(db.get(DOC)?.photoStatus).toBe("approved");
    expect(h.audit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        severity: "warning",
        details: { purged: 1, files: 1, failed: 1 },
      })
    );

    h.failing.clear();
    await run(90);
    expect(h.files.size).toBe(0);
    expect(db.get(DOC)?.photoStatus).toBe("removed");
  });

  it("borra imágenes sin documento sin crear uno", async () => {
    const orphan = "credentials/devfest/huerfana/photo.jpg";
    h.files = new Set([orphan]);
    await run(89);
    expect(h.files.size).toBe(0);
    expect(db.get("events/devfest/credentials/huerfana")).toBeUndefined();
  });

  it("una segunda corrida no hace nada", async () => {
    await run(89);
    h.audit.mockClear();
    await run(90);
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("no toca el mural ni archivos que no reconoce", async () => {
    const kept = [
      "mural/devfest/p1.jpg",
      "posts/images/a.jpg",
      "credentials/devfest/c1/otro.png",
    ];
    kept.forEach((name) => h.files.add(name));
    await run(400);
    expect(h.files).toEqual(new Set(kept));
  });

  it("sigue con los demás eventos cuando uno no se puede leer", async () => {
    h.files.add("credentials/borrado/x/photo.jpg");
    await run(89, async (slug) => (slug === "devfest" ? event(ENDS_AT) : null));
    expect(h.files).toEqual(new Set(["credentials/borrado/x/photo.jpg"]));
  });
});
