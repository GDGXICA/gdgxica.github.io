import { beforeEach, describe, expect, it, vi } from "vitest";

const loggerMock = vi.hoisted(() => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));

vi.mock("firebase-functions", () => ({ logger: loggerMock }));
vi.mock("../config", () => ({ GITHUB_TOKEN: { value: () => "token" } }));

import {
  createPublishedEventLoader,
  EventDataUnavailable,
} from "./credentialConfig";

const SLUG = "devfest-2026";
const INDEX = "events/index.json";
const FILE = `events/${SLUG}.json`;

/** The data repo: a missing path is a 404, `down` is every other failure. */
let files: Record<string, unknown>;
let down: boolean;
let reads: string[];
let clock: number;

function loader() {
  return createPublishedEventLoader(
    () => ({
      getFileContentIfExists: async <T>(path: string) => {
        reads.push(path);
        if (down) throw new Error("GitHub API GET: 502");
        return path in files ? { data: files[path] as T, sha: "sha" } : null;
      },
    }),
    () => clock
  );
}

function publish(event: Record<string, unknown>) {
  files = { [INDEX]: [{ id: SLUG }], [FILE]: { id: SLUG, ...event } };
}

const OPEN = {
  title: "DevFest ICA 2026",
  date: "2026-11-28T09:00:00",
  end_time: "01:30 PM",
  registration_url: "https://gdg.community.dev/devfest",
  credential: {
    enabled: true,
    group_letters: ["A", "Q", "I", "C"],
    max_credentials: 700,
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  publish(OPEN);
  down = false;
  reads = [];
  clock = 1_000_000;
});

describe("readPublishedEvent", () => {
  it("returns what the data repo publishes for a listed event", async () => {
    await expect(loader()(SLUG)).resolves.toEqual({
      title: "DevFest ICA 2026",
      registrationUrl: "https://gdg.community.dev/devfest",
      endsAt: Date.parse("2026-11-28T13:30:00-05:00"),
      credential: {
        enabled: true,
        groupLetters: ["A", "Q", "I", "C"],
        maxCredentials: 700,
      },
    });
  });

  it("returns null for an unlisted slug without fetching it", async () => {
    await expect(loader()("made-up")).resolves.toBeNull();
    expect(reads).toEqual([INDEX]);
  });

  it("returns null for a listed event whose file is gone", async () => {
    delete files[FILE];
    await expect(loader()(SLUG)).resolves.toBeNull();
  });

  it.each([
    ["no credential block", undefined],
    ["enabled false", { enabled: false }],
    ["enabled as a string", { enabled: "true" }],
  ])("is not enabled with %s", async (_name, credential) => {
    publish({ ...OPEN, credential });
    const event = await loader()(SLUG);
    expect(event?.credential.enabled).toBe(false);
  });

  it.each([
    ["missing", { enabled: true }],
    ["empty or zero", { enabled: true, group_letters: [], max_credentials: 0 }],
  ])(
    "falls back to A-D and no cap when they are %s",
    async (_name, credential) => {
      publish({ ...OPEN, credential });
      const event = await loader()(SLUG);
      expect(event?.credential.groupLetters).toEqual(["A", "B", "C", "D"]);
      expect(event?.credential.maxCredentials).toBeUndefined();
    }
  );

  it("uses the slug and no link when the event has neither", async () => {
    publish({ credential: { enabled: true } });
    await expect(loader()(SLUG)).resolves.toMatchObject({
      title: SLUG,
      registrationUrl: null,
    });
  });

  it("reads GitHub once a minute, however many requests arrive", async () => {
    const read = loader();
    await Promise.all([read(SLUG), read(SLUG), read("made-up")]);
    await read(SLUG);
    await read("another-made-up");
    expect(reads).toEqual([INDEX, FILE]);
  });

  it("picks up a closed registration after a minute", async () => {
    const read = loader();
    await read(SLUG);
    publish({ ...OPEN, credential: { enabled: false } });
    clock += 61_000;
    const event = await read(SLUG);
    expect(event?.credential.enabled).toBe(false);
  });

  it("keeps the last good answer while GitHub is failing", async () => {
    const read = loader();
    await read(SLUG);
    clock += 61_000;
    down = true;
    const event = await read(SLUG);
    expect(event?.credential.maxCredentials).toBe(700);
    expect(loggerMock.warn).toHaveBeenCalled();
  });

  it("refuses to guess when GitHub fails and nothing was read", async () => {
    down = true;
    await expect(loader()(SLUG)).rejects.toBeInstanceOf(EventDataUnavailable);
  });

  // A token that lost access answers 404, which must not read as "no events".
  it("treats a missing index as unavailable", async () => {
    files = {};
    await expect(loader()(SLUG)).rejects.toBeInstanceOf(EventDataUnavailable);
  });

  it("recovers once GitHub answers again", async () => {
    const read = loader();
    down = true;
    await expect(read(SLUG)).rejects.toBeInstanceOf(EventDataUnavailable);
    down = false;
    await expect(read(SLUG)).resolves.toMatchObject({
      title: "DevFest ICA 2026",
    });
  });
});
