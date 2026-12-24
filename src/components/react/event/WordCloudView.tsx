import { useCallback, useEffect, useMemo, useState } from "react";
import { getFirestore } from "@/lib/firebase";
import { isCleanWord, normalizeWord, WORD_MAX_LENGTH } from "@/lib/wordcloud";
import { useWordCloud } from "./useWordCloud";

interface Props {
  slug: string;
  instanceId: string;
  uid: string;
  title: string;
  prompt: string;
  maxWordsPerUser: number;
  closed?: boolean;
}

const MIN_FONT_REM = 0.9;
const SCALE_PER_LOG = 0.65;

function localStorageKey(slug: string, instanceId: string): string {
  return `gdg_wordcloud_count_${slug}_${instanceId}`;
}

function readSentCount(slug: string, instanceId: string): number {
  if (typeof window === "undefined") return 0;
  try {
    const v = window.localStorage.getItem(localStorageKey(slug, instanceId));
    return v ? Number(v) : 0;
  } catch {
    return 0;
  }
}

function writeSentCount(slug: string, instanceId: string, n: number) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(localStorageKey(slug, instanceId), String(n));
  } catch {
    return;
  }
}

export function WordCloudView({
  slug,
  instanceId,
  uid,
  title,
  prompt,
  maxWordsPerUser,
  closed = false,
}: Props) {
  const { words, loading } = useWordCloud(slug, instanceId);
  const [input, setInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentCount, setSentCount] = useState<number>(() =>
    readSentCount(slug, instanceId)
  );

  const syncSentCount = useCallback(async () => {
    if (!uid) return;
    try {
      const db = await getFirestore();
      const { doc, getDoc } = await import("firebase/firestore");
      const snap = await getDoc(
        doc(db, `events/${slug}/minigames/${instanceId}/word_quota/${uid}`)
      );
      const used = Number(snap.data()?.used ?? 0);
      setSentCount(used);
      writeSentCount(slug, instanceId, used);
    } catch {
      return;
    }
  }, [slug, instanceId, uid]);

  useEffect(() => {
    void syncSentCount();
  }, [syncSentCount]);

  const remaining = Math.max(0, maxWordsPerUser - sentCount);
  const trimmed = input.trim();

  const maxCount = useMemo(
    () => words.reduce((acc, w) => Math.max(acc, w.count), 1),
    [words]
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting || closed) return;
    if (remaining <= 0) {
      setError(`Ya enviaste tus ${maxWordsPerUser} palabras para este juego.`);
      return;
    }
    const normalized = normalizeWord(trimmed);
    if (!normalized) {
      setError("Escribe al menos una palabra.");
      return;
    }
    if (!isCleanWord(trimmed)) {
      setError("Por favor, elige una palabra respetuosa.");
      return;
    }
    if (trimmed.length > WORD_MAX_LENGTH) {
      setError(`Máximo ${WORD_MAX_LENGTH} caracteres.`);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const db = await getFirestore();
      const { doc, increment, serverTimestamp, writeBatch } =
        await import("firebase/firestore");
      const base = `events/${slug}/minigames/${instanceId}`;
      const batch = writeBatch(db);
      batch.set(
        doc(db, `${base}/word_quota/${uid}`),
        { used: increment(1), lastWordId: normalized },
        { merge: true }
      );
      batch.set(
        doc(db, `${base}/words/${normalized}`),
        {
          text: trimmed,
          normalized,
          count: increment(1),
          lastSubmittedAt: serverTimestamp(),
          firstSubmittedAt: serverTimestamp(),
        },
        { merge: true }
      );
      await batch.commit();
      const next = sentCount + 1;
      setSentCount(next);
      writeSentCount(slug, instanceId, next);
      setInput("");
      navigator.vibrate?.(10);
    } catch {
      setError("No pudimos enviar tu palabra. Inténtalo de nuevo.");
      await syncSentCount();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <div className="mb-5">
        <h2 className="m-0 font-(family-name:--font-display) text-[clamp(1.5rem,1.25rem+1.2vw,2.1rem)] leading-tight font-bold text-(--ink)">
          {title}
        </h2>
        <p className="mt-1.5 text-(--muted)">{prompt}</p>
      </div>

      {!closed && (
        <>
          <form
            onSubmit={handleSubmit}
            className="mb-3 flex flex-col gap-3 sm:flex-row"
          >
            <input
              type="text"
              value={input}
              maxLength={WORD_MAX_LENGTH}
              onChange={(e) => {
                setInput(e.target.value);
                setError(null);
              }}
              placeholder="Tu palabra..."
              autoComplete="off"
              autoCapitalize="sentences"
              enterKeyHint="send"
              className="min-h-12 flex-1 rounded-xl border border-(--line-strong) bg-(--surface-2) px-4 py-2.5 text-base text-(--ink) transition-colors placeholder:text-(--muted)/70 hover:border-(--muted) focus:border-(--ochre) disabled:opacity-50"
              disabled={remaining === 0}
            />
            <button
              type="submit"
              disabled={submitting || remaining === 0 || trimmed.length === 0}
              className="nb nb--primary w-full touch-manipulation disabled:opacity-45 sm:w-auto sm:min-w-40"
            >
              <span className="nb__label">
                {submitting ? "Enviando..." : "Enviar"}
              </span>
            </button>
          </form>
          <p className="mb-5 text-sm text-(--muted)">
            Te quedan{" "}
            <strong className="font-mono font-semibold text-(--ochre)">
              {remaining}
            </strong>{" "}
            de {maxWordsPerUser} palabras.
          </p>
        </>
      )}

      {closed && (
        <p className="mb-4 font-mono text-xs font-semibold tracking-wider text-(--ochre) uppercase">
          Nube cerrada · Resumen final
        </p>
      )}

      {error && (
        <p
          className="mb-3 border-l-2 border-red-400 pl-3 text-sm text-red-200"
          role="alert"
        >
          {error}
        </p>
      )}

      <div className="overflow-hidden rounded-2xl border border-(--line) bg-(--night) px-4 py-6 sm:px-6 sm:py-8">
        {loading && (
          <p className="text-center text-sm text-(--muted)">Cargando nube...</p>
        )}
        {!loading && words.length === 0 && (
          <p className="text-center text-sm text-(--muted)">
            Sé el primero en escribir una palabra.
          </p>
        )}
        {!loading && words.length > 0 && (
          <ul className="flex flex-wrap items-baseline justify-center gap-x-4 gap-y-2 sm:gap-x-5 sm:gap-y-2.5">
            {words.map((w) => {
              const ratio = Math.log(w.count + 1) / Math.log(maxCount + 1);
              const fontSize = Math.min(
                2,
                Math.max(MIN_FONT_REM, MIN_FONT_REM + ratio * SCALE_PER_LOG * 2)
              );
              const tone =
                ratio > 0.75
                  ? "text-(--ochre) font-bold"
                  : ratio > 0.4
                    ? "text-(--ink) font-semibold"
                    : "text-(--muted) font-medium";
              return (
                <li
                  key={w.id}
                  className={`animate-stage-pop-in max-w-full text-center tracking-[-0.015em] [overflow-wrap:anywhere] ${tone}`}
                  style={{ fontSize: `${fontSize}rem`, lineHeight: 1.2 }}
                >
                  {w.text}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
