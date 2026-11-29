import { describe, expect, it } from "vitest";
import { hasEnded, resolveEventState } from "@/utils/eventStatus";

// DevFest ICA 2026 as the loader sees it: Saturday 28 November, ending
// 13:30 in Ica (UTC-5), still marked "upcoming" in the data repo.
const devfest = {
  date: "sábado, 28 de noviembre de 2026",
  time: "09:00 AM - 01:30 PM",
  status: "upcoming",
  isHighlight: true,
};
const at = (iso: string) => new Date(iso);

describe("resolveEventState", () => {
  it("keeps an event upcoming and highlighted before it ends", () => {
    expect(resolveEventState(devfest, at("2026-11-28T13:29:00-05:00"))).toEqual(
      {
        status: "upcoming",
        isHighlight: true,
      }
    );
  });

  it("completes it and drops the highlight once it has ended", () => {
    expect(resolveEventState(devfest, at("2026-11-28T13:30:00-05:00"))).toEqual(
      {
        status: "completed",
        isHighlight: false,
      }
    );
  });

  it("completes an in-progress event that has ended", () => {
    const state = resolveEventState(
      { ...devfest, status: "in-progress" },
      at("2026-11-29T00:00:00-05:00")
    );
    expect(state.status).toBe("completed");
  });

  it("never revives an event marked completed by hand", () => {
    const state = resolveEventState(
      { ...devfest, status: "completed" },
      at("2026-11-01T00:00:00-05:00")
    );
    expect(state).toEqual({ status: "completed", isHighlight: false });
  });

  it("waits for the end of the day when there is no end time", () => {
    const open = { ...devfest, time: "09:00 AM - " };
    expect(
      resolveEventState(open, at("2026-11-28T20:00:00-05:00")).status
    ).toBe("upcoming");
    expect(
      resolveEventState(open, at("2026-11-29T00:00:00-05:00")).status
    ).toBe("completed");
  });

  it("leaves the status alone when the date cannot be read", () => {
    const state = resolveEventState(
      { ...devfest, date: "Invalid Date" },
      at("2026-11-29T00:00:00-05:00")
    );
    expect(state).toEqual({ status: "upcoming", isHighlight: true });
  });
});

describe("hasEnded", () => {
  it("compares against the instant, whatever the visitor's time zone", () => {
    const end = "2026-11-28T13:30:00-05:00";
    expect(hasEnded(end, at("2026-11-28T18:29:59Z"))).toBe(false);
    expect(hasEnded(end, at("2026-11-28T18:30:00Z"))).toBe(true);
  });
});
