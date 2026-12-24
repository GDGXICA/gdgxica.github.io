import { afterAll, afterEach, beforeAll, describe, it } from "vitest";
import { assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import {
  deleteDoc,
  doc,
  increment,
  serverTimestamp,
  getDoc,
  setDoc,
  updateDoc,
  writeBatch,
  type DocumentReference,
} from "firebase/firestore";
import { normalizeWord } from "../../src/lib/wordcloud";
import { cleanup, clearAll, getTestEnv } from "./setup";

const BASE = "events/devfest-2025/minigames/cloud-1";

async function seed(
  word?: { id: string; data: Record<string, unknown> },
  config: Record<string, unknown> | null = { maxWordsPerUser: 10 }
) {
  const env = await getTestEnv();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, BASE), {
      type: "wordcloud",
      state: "live",
      ...(config ? { config } : {}),
    });
    for (const uid of ["user-1", "user-2"]) {
      await setDoc(doc(db, `${BASE}/participants/${uid}`), { uid });
    }
    if (word) await setDoc(doc(db, `${BASE}/words/${word.id}`), word.data);
  });
  return env;
}

function clientPayload(raw: string) {
  const text = raw.trim();
  return {
    text,
    normalized: normalizeWord(text),
    count: increment(1),
    lastSubmittedAt: serverTimestamp(),
    firstSubmittedAt: serverTimestamp(),
  };
}

async function submit(raw: string, uid = "user-1") {
  const env = await getTestEnv();
  const db = env.authenticatedContext(uid).firestore();
  const payload = clientPayload(raw);
  const batch = writeBatch(db);
  batch.set(
    doc(db, `${BASE}/word_quota/${uid}`),
    { used: increment(1), lastWordId: payload.normalized },
    { merge: true }
  );
  batch.set(doc(db, `${BASE}/words/${payload.normalized}`), payload, {
    merge: true,
  });
  return batch.commit();
}

async function writeWithQuota(
  ref: DocumentReference,
  write: (batch: ReturnType<typeof writeBatch>) => void,
  uid = "user-1"
) {
  const batch = writeBatch(ref.firestore);
  batch.set(
    doc(ref.firestore, `${BASE}/word_quota/${uid}`),
    { used: increment(1), lastWordId: ref.id },
    { merge: true }
  );
  write(batch);
  return batch.commit();
}

async function wordRef(id: string, uid = "user-1") {
  const env = await getTestEnv();
  return doc(env.authenticatedContext(uid).firestore(), `${BASE}/words/${id}`);
}

const STORED = { text: "hola", normalized: "hola", count: 3 };

describe("firestore.rules — word cloud documents", () => {
  beforeAll(async () => {
    await getTestEnv();
  });

  afterEach(async () => {
    await clearAll();
  });

  afterAll(async () => {
    await cleanup();
  });

  describe("the real client keeps working", () => {
    it("accepts a first submission and repeats from others", async () => {
      await seed();
      await assertSucceeds(submit("hola"));
      await assertSucceeds(submit("Hola", "user-2"));
      await assertSucceeds(submit("¡HOLA!"));
    });

    it("counts a repeat on a hidden word, which stays hidden", async () => {
      await seed({ id: "hola", data: { ...STORED, hidden: true } });
      await assertSucceeds(submit("hola"));
    });

    it.each([
      "¡Árbol!",
      "Niño",
      "  IA  generativa ",
      "café ☕",
      "São Paulo",
      "C++",
      "café",
      "Über",
      "Crème brûlée",
      "Dvořák",
      "web 3.0",
      "front-end",
      "İstanbul",
      "a".repeat(60),
    ])("accepts %j", async (raw) => {
      await seed();
      await assertSucceeds(submit(raw));
    });

    it("folds every Latin accented letter the way the client does", async () => {
      await seed(undefined, { maxWordsPerUser: 1000 });
      const rejected: string[] = [];
      for (let code = 0xc0; code <= 0x17f; code++) {
        const raw = `x${String.fromCharCode(code)}`;
        await submit(raw).catch(() => rejected.push(raw));
      }
      if (rejected.length) throw new Error(`Rejected: ${rejected.join(" ")}`);
    }, 60_000);
  });

  describe("create", () => {
    const valid = { text: "hola", normalized: "hola", count: 1 };

    it.each([
      ["a moderation field", { ...valid, hidden: false }],
      ["an unknown field", { ...valid, weight: 9 }],
      ["a head start on the count", { ...valid, count: 1000 }],
      ["text that is not the word", { ...valid, text: "otra cosa" }],
    ])("rejects %s", async (_name, data) => {
      await seed();
      const ref = await wordRef("hola");
      await assertFails(writeWithQuota(ref, (b) => b.set(ref, data)));
    });

    it("rejects an id that is not normalised", async () => {
      await seed();
      const ref = await wordRef("Hola");
      await assertFails(
        writeWithQuota(ref, (b) => b.set(ref, { ...valid, normalized: "Hola" }))
      );
    });

    it("rejects a word longer than the client allows", async () => {
      await seed();
      const long = "a".repeat(61);
      const ref = await wordRef(long);
      await assertFails(
        writeWithQuota(ref, (b) =>
          b.set(ref, { text: long, normalized: long, count: 1 })
        )
      );
    });
  });

  describe("update", () => {
    const hidden = { id: "hola", data: { ...STORED, hidden: true } };

    it.each([
      ["undoing moderation", { hidden: false, count: 4 }],
      ["adding a field", { weight: 9, count: 4 }],
      ["jumping the count", { count: 1_000_000 }],
      ["lowering the count", { count: 2 }],
      ["rewriting without counting", { text: "Hola" }],
      ["swapping the text", { text: "otra cosa", count: 4 }],
      ["moving to another word", { normalized: "otra", count: 4 }],
      ["backdating", { lastSubmittedAt: new Date(0), count: 4 }],
    ])("rejects %s", async (_name, change) => {
      await seed(hidden);
      const ref = await wordRef("hola");
      await assertFails(writeWithQuota(ref, (b) => b.update(ref, change)));
    });

    it("rejects replacing the document to drop the hidden flag", async () => {
      await seed(hidden);
      const ref = await wordRef("hola");
      await assertFails(
        writeWithQuota(ref, (b) => b.set(ref, { ...STORED, count: 4 }))
      );
    });

    it("rejects deletes", async () => {
      await seed(hidden);
      await assertFails(deleteDoc(await wordRef("hola")));
    });
  });

  describe("vote limit", () => {
    const quotaRef = async (uid = "user-1", asUid = uid) => {
      const env = await getTestEnv();
      return doc(
        env.authenticatedContext(asUid).firestore(),
        `${BASE}/word_quota/${uid}`
      );
    };

    it("stops a participant at the configured maximum, repeats included", async () => {
      await seed(undefined, { maxWordsPerUser: 2 });
      await assertSucceeds(submit("hola"));
      await assertSucceeds(submit("hola"));
      await assertFails(submit("hola"));
      await assertFails(submit("otra"));
      await assertSucceeds(submit("hola", "user-2"));
    });

    it("falls back to three words when the instance has no limit", async () => {
      await seed(undefined, null);
      for (const word of ["uno", "dos", "tres"]) {
        await assertSucceeds(submit(word));
      }
      await assertFails(submit("cuatro"));
    });

    it("rejects a word that does not spend quota", async () => {
      await seed({ id: "hola", data: STORED });
      await assertFails(
        updateDoc(await wordRef("hola"), { count: increment(1) })
      );
      await assertSucceeds(submit("hola"));
      await assertFails(
        updateDoc(await wordRef("hola"), { count: increment(1) })
      );
    });

    it("rejects several words paid with a single vote", async () => {
      await seed();
      const first = await wordRef("hola");
      const second = doc(first.firestore, `${BASE}/words/mundo`);
      await assertFails(
        writeWithQuota(first, (b) => {
          b.set(first, { text: "hola", normalized: "hola", count: 1 });
          b.set(second, { text: "mundo", normalized: "mundo", count: 1 });
        })
      );
    });

    it("rejects resetting, skipping or deleting the quota", async () => {
      await seed();
      await submit("hola");
      await submit("mundo");
      const ref = await quotaRef();
      await assertFails(setDoc(ref, { used: 1, lastWordId: "hola" }));
      await assertFails(updateDoc(ref, { used: 0 }));
      await assertFails(updateDoc(ref, { used: 9 }));
      await assertFails(deleteDoc(ref));
    });

    it("keeps each quota private to its participant", async () => {
      await seed();
      await submit("hola");
      await assertSucceeds(getDoc(await quotaRef()));
      await assertFails(getDoc(await quotaRef("user-1", "user-2")));
      await assertFails(
        setDoc(await quotaRef("user-2", "user-1"), {
          used: 1,
          lastWordId: "hola",
        })
      );
    });
  });
});
