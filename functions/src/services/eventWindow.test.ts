import { describe, expect, it } from "vitest";
import { eventEndsAt, hasEventEnded } from "./eventWindow";

const at = (iso: string) => Date.parse(iso);

describe("eventEndsAt", () => {
  it("reads the published end time as Lima time", () => {
    expect(eventEndsAt("2026-11-28T09:00:00", "01:30 PM")).toBe(
      at("2026-11-28T13:30:00-05:00")
    );
  });

  it("accepts a 24-hour end time", () => {
    expect(eventEndsAt("2026-11-28T09:00:00", "18:00")).toBe(
      at("2026-11-28T18:00:00-05:00")
    );
  });

  it("accepts a date without a start time", () => {
    expect(eventEndsAt("2026-11-28", "01:30 PM")).toBe(
      at("2026-11-28T13:30:00-05:00")
    );
  });

  // Same rule as the public site: finishing early is worse than finishing
  // a few hours late.
  it.each([[""], [undefined], ["al terminar"]])(
    "falls back to the end of the day when the end time is %j",
    (endTime) => {
      expect(eventEndsAt("2026-11-28T09:00:00", endTime)).toBe(
        at("2026-11-28T23:59:59-05:00")
      );
    }
  );

  it("falls back to the end of the day when the end is not after the start", () => {
    expect(eventEndsAt("2026-11-28T14:00:00", "09:00 AM")).toBe(
      at("2026-11-28T23:59:59-05:00")
    );
  });

  it.each([[undefined], [""], ["28 de noviembre"], ["2026-13-45T09:00:00"]])(
    "answers null when the date is %j",
    (date) => {
      expect(eventEndsAt(date, "01:30 PM")).toBeNull();
    }
  );
});

describe("hasEventEnded", () => {
  const end = at("2026-11-28T13:30:00-05:00");

  it("is open until the very end time", () => {
    expect(hasEventEnded(end, end - 1)).toBe(false);
  });

  it("is over from the end time on", () => {
    expect(hasEventEnded(end, end)).toBe(true);
  });

  // Nothing to compare against: treat it as over rather than leave uploads
  // open forever.
  it("treats an unknown end as over", () => {
    expect(hasEventEnded(null, 0)).toBe(true);
  });
});
