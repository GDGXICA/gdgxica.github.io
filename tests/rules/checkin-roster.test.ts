import { afterAll, afterEach, beforeAll, describe, it } from "vitest";
import { assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from "firebase/firestore";
import { cleanup, clearAll, getTestEnv } from "./setup";

const SLUG = "devfest-ica-2026";
const ATTENDEE = `events/${SLUG}/roster/t_GOOGA263171317`;

async function seedRole(
  uid: string,
  role: string,
  over: Record<string, unknown> = {}
) {
  const env = await getTestEnv();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), `users/${uid}`), { uid, role, ...over });
  });
}

function checkin(uid: string, fields: Record<string, unknown>) {
  return { lastActionBy: uid, lastActionAt: serverTimestamp(), ...fields };
}

async function seedAttendee(over: Record<string, unknown> = {}) {
  const env = await getTestEnv();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), ATTENDEE), {
      ticketNumber: "GOOGA263171317",
      firstName: "Alex Alberto",
      lastName: "Quintanilla Garcia",
      email: "wcandry@gmail.com",
      bevyCheckinAt: null,
      checkedIn: false,
      checkedInAt: null,
      checkedInBy: null,
      checkedInByName: null,
      note: null,
      dniVerified: false,
      ...over,
    });
  });
}

describe("checkin roster rules", () => {
  beforeAll(async () => {
    await getTestEnv();
  });
  afterEach(async () => {
    await clearAll();
  });
  afterAll(async () => {
    await cleanup();
  });

  describe("read access", () => {
    it("denies anonymous reads — the roster holds attendee emails", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      const anon = env.unauthenticatedContext().firestore();
      await assertFails(getDoc(doc(anon, ATTENDEE)));
    });

    it("denies a signed-in member (public read on events/ must not cascade)", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("member-1", "member");
      const member = env.authenticatedContext("member-1").firestore();
      await assertFails(getDoc(doc(member, ATTENDEE)));
    });

    it("denies a signed-in user with no users/ doc at all", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      const ghost = env.authenticatedContext("ghost").firestore();
      await assertFails(getDoc(doc(ghost, ATTENDEE)));
    });

    it("denies an anonymous user registered as member", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      const anonUid = "anon-visitor";
      const anon = env.authenticatedContext(anonUid).firestore();

      await assertFails(
        setDoc(doc(anon, `users/${anonUid}`), {
          uid: anonUid,
          email: "",
          displayName: "",
          photoURL: "",
          role: "member",
        })
      );

      await seedRole(anonUid, "member");
      await assertFails(getDoc(doc(anon, ATTENDEE)));
    });

    it("denies self-escalation to organizer to reach the roster", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("climber", "member");
      const climber = env.authenticatedContext("climber").firestore();
      await assertFails(
        updateDoc(doc(climber, "users/climber"), { role: "organizer" })
      );
      await assertFails(getDoc(doc(climber, ATTENDEE)));
    });

    it("allows an organizer", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertSucceeds(getDoc(doc(org, ATTENDEE)));
    });

    it("allows an admin", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("adm-1", "admin");
      const adm = env.authenticatedContext("adm-1").firestore();
      await assertSucceeds(getDoc(doc(adm, ATTENDEE)));
    });
  });

  describe("revocations", () => {
    it("denies reading the roster when roster:read was revoked", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer", { revocations: ["roster:read"] });
      const org = env.authenticatedContext("org-1").firestore();
      await assertFails(getDoc(doc(org, ATTENDEE)));
    });

    it("denies an admin whose roster:read was revoked", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("adm-1", "admin", { revocations: ["roster:read"] });
      const adm = env.authenticatedContext("adm-1").firestore();
      await assertFails(getDoc(doc(adm, ATTENDEE)));
    });

    it("denies marking someone present when checkin:operate was revoked", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer", {
        revocations: ["checkin:operate"],
      });
      const org = env.authenticatedContext("org-1").firestore();
      await assertFails(
        updateDoc(
          doc(org, ATTENDEE),
          checkin("org-1", { checkedIn: true, checkedInBy: "org-1" })
        )
      );
    });

    it("still allows reading when only checkin:operate was revoked", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer", {
        revocations: ["checkin:operate"],
      });
      const org = env.authenticatedContext("org-1").firestore();
      await assertSucceeds(getDoc(doc(org, ATTENDEE)));
    });

    it("denies reading import metadata when roster:read was revoked", async () => {
      const env = await getTestEnv();
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(
          doc(ctx.firestore(), `events/${SLUG}/checkinMeta/current`),
          { rosterCount: 34 }
        );
      });
      await seedRole("org-1", "organizer", { revocations: ["roster:read"] });
      const org = env.authenticatedContext("org-1").firestore();
      await assertFails(getDoc(doc(org, `events/${SLUG}/checkinMeta/current`)));
    });

    it("leaves an unrelated revocation alone", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer", { revocations: ["events:write"] });
      const org = env.authenticatedContext("org-1").firestore();
      await assertSucceeds(getDoc(doc(org, ATTENDEE)));
    });
  });

  describe("first check-in on a freshly imported document", () => {
    async function seedImportedOnly() {
      const env = await getTestEnv();
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), ATTENDEE), {
          ticketNumber: "GOOGA263171317",
          firstName: "Alex Alberto",
          lastName: "Quintanilla Garcia",
          email: "wcandry@gmail.com",
          searchTokens: ["alex", "quintanilla"],
          bevyCheckinAt: null,
          lastImportId: "imp_1",
        });
      });
    }

    it("allows an organizer to add the check-in keys", async () => {
      const env = await getTestEnv();
      await seedImportedOnly();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertSucceeds(
        updateDoc(
          doc(org, ATTENDEE),
          checkin("org-1", {
            checkedIn: true,
            checkedInAt: serverTimestamp(),
            checkedInBy: "org-1",
            checkedInByName: "Alvaro",
          })
        )
      );
    });

    it("still rejects a roster field smuggled into that first write", async () => {
      const env = await getTestEnv();
      await seedImportedOnly();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertFails(
        updateDoc(
          doc(org, ATTENDEE),
          checkin("org-1", {
            checkedIn: true,
            checkedInBy: "org-1",
            email: "attacker@evil.com",
          })
        )
      );
    });
  });

  describe("bounds on the remaining allowlisted fields", () => {
    it("rejects an over-long checkedInByName", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertFails(
        updateDoc(
          doc(org, ATTENDEE),
          checkin("org-1", {
            checkedIn: true,
            checkedInBy: "org-1",
            checkedInByName: "x".repeat(121),
          })
        )
      );
    });

    it("rejects an over-long lastActionByName", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertFails(
        updateDoc(
          doc(org, ATTENDEE),
          checkin("org-1", {
            checkedIn: true,
            checkedInBy: "org-1",
            lastActionByName: "x".repeat(121),
          })
        )
      );
    });

    it("rejects a dniMatchScore outside 0..1", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertFails(
        updateDoc(
          doc(org, ATTENDEE),
          checkin("org-1", {
            checkedIn: true,
            checkedInBy: "org-1",
            dniMatchScore: 7,
          })
        )
      );
    });

    it("rejects a non-boolean dniVerified", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertFails(
        updateDoc(
          doc(org, ATTENDEE),
          checkin("org-1", {
            checkedIn: true,
            checkedInBy: "org-1",
            dniVerified: "yes",
          })
        )
      );
    });
  });

  describe("check-in writes", () => {
    it("rejects a backdated check-in", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertFails(
        updateDoc(
          doc(org, ATTENDEE),
          checkin("org-1", {
            checkedIn: true,
            checkedInAt: new Date(Date.now() - 86_400_000),
            checkedInBy: "org-1",
          })
        )
      );
    });

    it("rejects marking someone present without the server time", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertFails(
        updateDoc(
          doc(org, ATTENDEE),
          checkin("org-1", { checkedIn: true, checkedInBy: "org-1" })
        )
      );
    });

    it("rejects an unmark that leaves the check-in time or author behind", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertSucceeds(
        updateDoc(
          doc(org, ATTENDEE),
          checkin("org-1", {
            checkedIn: true,
            checkedInAt: serverTimestamp(),
            checkedInBy: "org-1",
          })
        )
      );
      await assertFails(
        updateDoc(
          doc(org, ATTENDEE),
          checkin("org-1", { checkedIn: false, checkedInBy: null })
        )
      );
      await assertFails(
        updateDoc(
          doc(org, ATTENDEE),
          checkin("org-1", { checkedIn: false, checkedInAt: null })
        )
      );
      await assertSucceeds(
        updateDoc(
          doc(org, ATTENDEE),
          checkin("org-1", {
            checkedIn: false,
            checkedInAt: null,
            checkedInBy: null,
          })
        )
      );
    });

    it("rejects writing a note or the DNI verification fields", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      for (const extra of [
        { note: "ok" },
        { dniVerified: true },
        { dniMatchScore: 1 },
        { dniMatchedName: "Alex" },
        { dniVerifiedAt: serverTimestamp() },
      ]) {
        await assertFails(
          updateDoc(
            doc(org, ATTENDEE),
            checkin("org-1", {
              checkedIn: true,
              checkedInAt: serverTimestamp(),
              checkedInBy: "org-1",
              ...extra,
            })
          )
        );
      }
    });

    it("allows an organizer to mark someone present", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertSucceeds(
        updateDoc(
          doc(org, ATTENDEE),
          checkin("org-1", {
            checkedIn: true,
            checkedInAt: serverTimestamp(),
            checkedInBy: "org-1",
            checkedInByName: "Alvaro",
          })
        )
      );
    });

    it("allows un-checking, attributed to whoever did it", async () => {
      const env = await getTestEnv();
      await seedAttendee({ checkedIn: true, checkedInBy: "org-1" });
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertSucceeds(
        updateDoc(
          doc(org, ATTENDEE),
          checkin("org-1", {
            checkedIn: false,
            checkedInAt: null,
            checkedInBy: null,
          })
        )
      );
    });

    it("denies un-checking without saying who did it", async () => {
      const env = await getTestEnv();
      await seedAttendee({ checkedIn: true, checkedInBy: "org-1" });
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertFails(
        updateDoc(doc(org, ATTENDEE), {
          checkedIn: false,
          checkedInAt: null,
          checkedInBy: null,
        })
      );
    });

    it("denies a backdated lastActionAt", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertFails(
        updateDoc(doc(org, ATTENDEE), {
          checkedIn: true,
          checkedInBy: "org-1",
          lastActionBy: "org-1",
          lastActionAt: Timestamp.fromMillis(1000),
        })
      );
    });

    it("denies a write with no lastActionAt at all", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertFails(
        updateDoc(doc(org, ATTENDEE), {
          checkedIn: true,
          checkedInBy: "org-1",
          lastActionBy: "org-1",
        })
      );
    });

    it("denies marking someone present without saying who did it", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertFails(
        updateDoc(doc(org, ATTENDEE), {
          checkedIn: true,
          checkedInBy: "org-1",
        })
      );
    });

    it("denies attributing the action to somebody else", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertFails(
        updateDoc(
          doc(org, ATTENDEE),
          checkin("otra-persona", {
            checkedIn: true,
            checkedInBy: "org-1",
          })
        )
      );
    });

    it("denies a member marking someone present", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("member-1", "member");
      const member = env.authenticatedContext("member-1").firestore();
      await assertFails(
        updateDoc(
          doc(member, ATTENDEE),
          checkin("member-1", {
            checkedIn: true,
            checkedInBy: "member-1",
          })
        )
      );
    });

    it("denies attributing a check-in to somebody else", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertFails(
        updateDoc(
          doc(org, ATTENDEE),
          checkin("org-1", {
            checkedIn: true,
            checkedInBy: "someone-else",
          })
        )
      );
    });
  });

  describe("roster fields are immutable from the client", () => {
    it("denies rewriting the attendee email", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertFails(
        updateDoc(
          doc(org, ATTENDEE),
          checkin("org-1", { email: "attacker@evil.com" })
        )
      );
    });

    it("denies rewriting the name", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertFails(
        updateDoc(doc(org, ATTENDEE), checkin("org-1", { firstName: "Otro" }))
      );
    });

    it("denies faking bevyCheckinAt, which the Bevy sync diffs against", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertFails(
        updateDoc(
          doc(org, ATTENDEE),
          checkin("org-1", { bevyCheckinAt: new Date() })
        )
      );
    });

    it("denies smuggling a roster field alongside a valid check-in", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertFails(
        updateDoc(
          doc(org, ATTENDEE),
          checkin("org-1", {
            checkedIn: true,
            checkedInBy: "org-1",
            email: "attacker@evil.com",
          })
        )
      );
    });

    it("denies a non-boolean checkedIn", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertFails(
        updateDoc(
          doc(org, ATTENDEE),
          checkin("org-1", { checkedIn: "yes", checkedInBy: "org-1" })
        )
      );
    });

    it("denies an over-long note", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertFails(
        updateDoc(
          doc(org, ATTENDEE),
          checkin("org-1", {
            checkedIn: true,
            checkedInBy: "org-1",
            note: "x".repeat(201),
          })
        )
      );
    });
  });

  describe("create and delete are Admin SDK only", () => {
    it("denies an organizer creating a roster doc directly", async () => {
      const env = await getTestEnv();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertFails(
        setDoc(doc(org, `events/${SLUG}/roster/t_FAKE`), {
          ticketNumber: "FAKE",
          email: "x@x.com",
          checkedIn: false,
        })
      );
    });

    it("denies an admin deleting a roster doc", async () => {
      const env = await getTestEnv();
      await seedAttendee();
      await seedRole("adm-1", "admin");
      const adm = env.authenticatedContext("adm-1").firestore();
      await assertFails(deleteDoc(doc(adm, ATTENDEE)));
    });
  });

  describe("checkinMeta", () => {
    it("allows an organizer to read import metadata", async () => {
      const env = await getTestEnv();
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(
          doc(ctx.firestore(), `events/${SLUG}/checkinMeta/current`),
          {
            rosterCount: 34,
          }
        );
      });
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertSucceeds(
        getDoc(doc(org, `events/${SLUG}/checkinMeta/current`))
      );
    });

    it("denies client writes to import metadata", async () => {
      const env = await getTestEnv();
      await seedRole("org-1", "organizer");
      const org = env.authenticatedContext("org-1").firestore();
      await assertFails(
        setDoc(doc(org, `events/${SLUG}/checkinMeta/current`), {
          rosterCount: 999,
        })
      );
    });
  });
});
