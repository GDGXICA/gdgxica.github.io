import { describe, expect, it } from "vitest";
import { formatSpanishDate, formatTime } from "@/loaders/fetch-gdg-data";
import { eventEndISO } from "@/utils/eventStatus";
import { eventEndsAt } from "../../../functions/src/services/eventWindow";

// The upload screens close using the site's rule and the API closes using
// its own copy. They have to agree on the instant, from the same raw data.
describe("el cierre de subidas coincide entre el sitio y la API", () => {
  it.each([
    ["2026-11-28T09:00:00", "01:30 PM"],
    ["2025-11-29T08:00:00", "01:30 PM"],
    ["2026-05-09T08:00:00", "02:10 PM"],
    ["2024-11-23T09:00:00", "06:00 PM"],
    ["2026-02-21T14:00:00", "04:00 PM"],
    ["2026-11-28T09:00:00", "12:00 PM"],
    ["2026-11-28T09:00:00", ""],
    ["2026-11-28T14:00:00", "09:00 AM"],
  ])("%s hasta %j", (date, endTime) => {
    const published = {
      date: formatSpanishDate(date),
      time: formatTime(date, endTime),
    };

    expect(eventEndsAt(date, endTime)).toBe(
      Date.parse(eventEndISO(published) as string)
    );
  });
});
