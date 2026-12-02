import { useEffect, useState } from "react";
import { hasEnded } from "@/utils/eventStatus";

// setTimeout overflows past this and fires at once, so longer waits are
// taken in steps.
const MAX_DELAY_MS = 2_147_483_647;

/**
 * Whether the event is over, flipping on its own when the time comes: a
 * phone or a projector left open must stop offering uploads without a
 * reload. This is only what the screen shows; the API enforces the rule.
 *
 * Starts false so the server render and the first client render agree.
 */
export function useHasEnded(endsAt: string | null | undefined): boolean {
  const [ended, setEnded] = useState(false);

  useEffect(() => {
    let timer: number | undefined;
    const check = () => {
      if (!endsAt) return setEnded(false);
      if (hasEnded(endsAt, new Date())) return setEnded(true);
      setEnded(false);
      const left = Date.parse(endsAt) - Date.now();
      timer = window.setTimeout(check, Math.min(left, MAX_DELAY_MS));
    };
    check();
    return () => window.clearTimeout(timer);
  }, [endsAt]);

  return ended;
}
