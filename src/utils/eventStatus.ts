// An event's status and highlight are typed by hand in gdg-ica-data, and
// nobody goes back to edit them when the event is over. The end time is
// already in the data, so it has the last word: once it has passed, the
// event is finished and no longer highlighted.

import { getEventDates, type EventDateLike } from "./eventDates";

export interface EventStateInput extends EventDateLike {
  status: string;
  isHighlight: boolean;
}

/**
 * The instant the event ends, as ISO 8601 in Lima time, or null when the
 * date cannot be read. Without a usable end time it is the end of the day:
 * finishing an event early is worse than finishing it a few hours late.
 */
export function eventEndISO(data: EventDateLike): string | null {
  const { startISO, endISO } = getEventDates(data);
  // parseSpanishDate answers with the epoch when it cannot read a date.
  if (new Date(startISO).getUTCFullYear() <= 1970) return null;
  if (new Date(endISO) > new Date(startISO)) return endISO;
  return startISO.replace(/T[\d:]+/, "T23:59:59");
}

export function hasEnded(endISO: string, now: Date): boolean {
  return now.getTime() >= new Date(endISO).getTime();
}

export function resolveEventState(
  event: EventStateInput,
  now: Date
): { status: string; isHighlight: boolean } {
  const end = eventEndISO(event);
  const finished =
    event.status === "completed" || (end !== null && hasEnded(end, now));

  return {
    status: finished ? "completed" : event.status,
    isHighlight: !finished && event.isHighlight,
  };
}
