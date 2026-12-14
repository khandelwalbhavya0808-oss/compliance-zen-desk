import { useSyncExternalStore } from "react";

/**
 * The current time for rendering — or `null` while a page is server-rendered
 * and while the browser hydrates it.
 *
 * Text derived from "now" ("3 min ago", "in 21 days", today's date) cannot be
 * the same on the server and in the browser, because they render at different
 * moments. React then rejects the server HTML and rebuilds the page. Rendering
 * a stable value when this returns `null` keeps the first paint identical on
 * both sides; React re-renders with the real time immediately after hydration.
 * Client-side navigations get the time straight away.
 *
 * The value refreshes every 30 seconds, so relative times stay accurate.
 */
export function useNow(): number | null {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

const TICK_MS = 30_000;

let current = 0;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function tick() {
  current = Date.now();
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!timer) {
    // Nothing was ticking, so the stored time may be old.
    current = Date.now();
    timer = setInterval(tick, TICK_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

function getSnapshot(): number {
  if (current === 0) current = Date.now();
  return current;
}

function getServerSnapshot(): null {
  return null;
}
