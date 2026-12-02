import { logger } from "firebase-functions";
import { GITHUB_TOKEN } from "../config";
import { GitHubService } from "./github";
import { eventEndsAt } from "./eventWindow";
import { TtlCache } from "./ttlCache";

// What the data repo publishes about an event, for the public credential
// and mural routes. The data repo is the source of truth the site is built
// from; nothing copies the `credential` block or the dates into Firestore.

const TTL_MS = 60_000;
const MAX_ENTRIES = 200;
const INDEX_PATH = "events/index.json";

// Applied when the event enables credentials without naming letters. The
// data repo's own schema defaults to [], so this is a normal case.
const DEFAULT_GROUP_LETTERS = ["A", "B", "C", "D"];

export interface PublishedEvent {
  title: string;
  registrationUrl: string | null;
  /** Epoch milliseconds, or null when the published date cannot be read. */
  endsAt: number | null;
  credential: {
    enabled: boolean;
    groupLetters: string[];
    maxCredentials: number | undefined;
  };
}

/** GitHub could not be read and there is no earlier answer to fall back on. */
export class EventDataUnavailable extends Error {
  constructor(path: string) {
    super(`event data unavailable: ${path}`);
  }
}

interface EventFile {
  title?: string;
  registration_url?: string | null;
  date?: unknown;
  end_time?: unknown;
  credential?: {
    enabled?: unknown;
    group_letters?: string[];
    max_credentials?: number;
  };
}

type DataReader = Pick<GitHubService, "getFileContentIfExists">;

export function createPublishedEventLoader(
  reader: () => DataReader = () => new GitHubService(GITHUB_TOKEN.value()),
  now: () => number = () => Date.now()
) {
  const cache = new TtlCache<unknown>(TTL_MS, now, MAX_ENTRIES);
  // Only the index and the files of listed events ever get in here, so the
  // map cannot be grown by requesting made-up slugs.
  const lastGood = new Map<string, unknown>();

  async function read<T>(path: string, load: () => Promise<T>): Promise<T> {
    try {
      const value = (await cache.getOrLoad(path, load)) as T;
      lastGood.set(path, value);
      return value;
    } catch (err) {
      if (lastGood.has(path)) {
        logger.warn("event_data.stale", { path, err });
        return lastGood.get(path) as T;
      }
      logger.error("event_data.unavailable", { path, err });
      throw new EventDataUnavailable(path);
    }
  }

  async function readFile<T>(path: string): Promise<T | null> {
    const file = await reader().getFileContentIfExists<T>(path);
    return file?.data ?? null;
  }

  /** Returns null for an event the data repo does not publish. */
  return async function readPublishedEvent(
    slug: string
  ): Promise<PublishedEvent | null> {
    const index = await read(INDEX_PATH, async () => {
      const entries = await readFile<{ id: string }[]>(INDEX_PATH);
      // A token that lost access also answers 404, so a missing index is
      // a failure, never "there are no events".
      if (!entries) throw new Error("events index not found");
      return entries;
    });
    if (!index.some((entry) => entry.id === slug)) return null;

    const path = `events/${slug}.json`;
    const file = await read(path, () => readFile<EventFile>(path));
    if (!file) return null;

    const letters = file.credential?.group_letters;
    const cap = file.credential?.max_credentials;
    return {
      title: file.title || slug,
      registrationUrl: file.registration_url || null,
      endsAt: eventEndsAt(file.date, file.end_time),
      credential: {
        enabled: file.credential?.enabled === true,
        groupLetters: letters?.length ? letters : DEFAULT_GROUP_LETTERS,
        // An absent or non-positive cap means unlimited: a zero read as
        // "issue nothing" would silently close registration.
        maxCredentials: typeof cap === "number" && cap > 0 ? cap : undefined,
      },
    };
  };
}

export const readPublishedEvent = createPublishedEventLoader();
