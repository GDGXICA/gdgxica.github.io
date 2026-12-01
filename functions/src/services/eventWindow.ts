import { parseClock } from "./certificateContent";

// When an event is over, according to what the data repo publishes: `date`
// is local ISO without a zone ("2026-11-28T09:00:00") and `end_time` free
// 12-hour text ("01:30 PM"). The rule mirrors `eventEndISO` in
// src/utils/eventStatus.ts, so the API closes things at the same instant
// the site starts calling the event finished.

// Ica is UTC-5 all year: Peru has no daylight saving time.
const LIMA_OFFSET = "-05:00";
const END_OF_DAY = "23:59:59";

const pad = (n: number) => String(n).padStart(2, "0");

function limaInstant(day: string, clock: string): number {
  return Date.parse(`${day}T${clock}${LIMA_OFFSET}`);
}

/**
 * The instant the event ends, in epoch milliseconds, or null when the date
 * cannot be read. Without a usable end time it is the end of the day.
 */
export function eventEndsAt(date: unknown, endTime: unknown): number | null {
  if (typeof date !== "string") return null;
  const match = date
    .trim()
    .match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{1,2}):(\d{2}))?/);
  if (!match) return null;

  const [, day, startHour, startMinute] = match;
  const endOfDay = limaInstant(day, END_OF_DAY);
  if (Number.isNaN(endOfDay)) return null;

  const end = typeof endTime === "string" ? parseClock(endTime) : null;
  if (!end) return endOfDay;

  const endsAt = limaInstant(day, `${pad(end.h)}:${pad(end.m)}:00`);
  const startsAt = limaInstant(
    day,
    `${pad(Number(startHour ?? 0))}:${startMinute ?? "00"}:00`
  );
  return endsAt > startsAt ? endsAt : endOfDay;
}

/** An unknown end counts as over: nothing should stay open forever. */
export function hasEventEnded(endsAt: number | null, now: number): boolean {
  return endsAt === null || now >= endsAt;
}
