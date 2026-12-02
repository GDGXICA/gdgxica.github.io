// What a participant may and may not do to a word cloud document. The
// payload helper mirrors WordCloudView.tsx and runs the client's own
// normaliser, so a rule that drifts from either one fails here.
import { afterAll, afterEach, beforeAll, describe, it } from "vitest";
import { assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import {
  deleteDoc,
  doc,
  increment,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import { normalizeWord } from "../../src/lib/wordcloud";
import { cleanup, clearAll, getTestEnv } from "./setup";

const BASE = "events/devfest-2025/minigames/cloud-1";

async function seed(word?: { id: string; data: Record<string, unknown> }) {
  const env = await getTestEnv();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, BASE), { type: "wordcloud", state: "live" });
    for (const uid of ["user-1", "user-2"]) {
      await setDoc(doc(db, `${BASE}/participants/${uid}`), { uid });
    }
    if (word) await setDoc(doc(db, `${BASE}/words/${word.id}`), word.data);
  });
  return env;
}

/** Exactly what the client sends, on the first submission and every repeat. */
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
  return setDoc(doc(db, `${BASE}/words/${payload.normalized}`), payload, {
    merge: true,
  });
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
      await seed();
      const rejected: string[] = [];
      for (let code = 0xc0; code <= 0x17f; code++) {
        const raw = `x${String.fromCharCode(code)}`;
        // A word per letter: "xa", "xe"… repeats are updates, also covered.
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
      await assertFails(setDoc(await wordRef("hola"), data));
    });

    it("rejects an id that is not normalised", async () => {
      await seed();
      await assertFails(
        setDoc(await wordRef("Hola"), { ...valid, normalized: "Hola" })
      );
    });

    it("rejects a word longer than the client allows", async () => {
      await seed();
      const long = "a".repeat(61);
      await assertFails(
        setDoc(await wordRef(long), {
          text: long,
          normalized: long,
          count: 1,
        })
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
      await assertFails(updateDoc(await wordRef("hola"), change));
    });

    it("rejects replacing the document to drop the hidden flag", async () => {
      await seed(hidden);
      await assertFails(setDoc(await wordRef("hola"), { ...STORED, count: 4 }));
    });

    it("rejects deletes", async () => {
      await seed(hidden);
      await assertFails(deleteDoc(await wordRef("hola")));
    });
  });
});
