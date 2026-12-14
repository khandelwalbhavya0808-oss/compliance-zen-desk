/**
 * Presentation helpers. Dates are stored as ISO strings and formatted here only.
 *
 * Pages are rendered on the server and then hydrated in the browser, and the
 * two must produce the same text. So nothing here depends on where it runs
 * unless the caller asks: dates are formatted in UTC, and the helpers that
 * depend on "now" take it as an argument. Pass `useNow()` from render code —
 * it is `null` until the page is live, and these helpers then return a stable
 * value. `src/components/time.tsx` wraps the common cases.
 */

const DATE = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const DATE_TIME_PARTS = {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
} as const;
const DATE_TIME_UTC = new Intl.DateTimeFormat("en-GB", { ...DATE_TIME_PARTS, timeZone: "UTC" });
/** The runtime's own timezone: the reader's, in the browser. */
const DATE_TIME_LOCAL = new Intl.DateTimeFormat("en-GB", DATE_TIME_PARTS);

/**
 * A calendar date. Formatted in UTC so that "2026-12-05" reads 5 Dec 2026 in
 * every timezone, on the server and in the browser alike.
 */
export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value.length === 10 ? `${value}T00:00:00Z` : value);
  return Number.isNaN(date.getTime()) ? value : DATE.format(date);
}

/**
 * An instant as date and time. In UTC (labelled) by default, which renders the
 * same everywhere; `local: true` uses the runtime's timezone — only once the
 * page is live in the browser (`<DateTime>` does this).
 */
export function formatDateTime(
  value: string | null | undefined,
  options: { local?: boolean } = {},
): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return options.local ? DATE_TIME_LOCAL.format(date) : `${DATE_TIME_UTC.format(date)} UTC`;
}

/**
 * Whole days from today (UTC) to `value`. `now` defaults to the current time;
 * `null` (not yet hydrated) gives `null`.
 */
export function daysUntil(
  value: string | null | undefined,
  now: number | null = Date.now(),
): number | null {
  if (!value || now === null) return null;
  const target = new Date(value.length === 10 ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(target.getTime())) return null;
  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  return Math.round((target.getTime() - today.getTime()) / 86_400_000);
}

/**
 * "in 21 days", "today", "6 days ago" — used next to effective dates. With
 * `now` null (not yet hydrated) it gives the date itself.
 */
export function describeDeadline(
  value: string | null | undefined,
  now: number | null = Date.now(),
): string {
  if (value && now === null) return formatDate(value);
  const days = daysUntil(value, now);
  if (days === null) return "—";
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 0 ? `in ${days} days` : `${Math.abs(days)} days ago`;
}

/**
 * The effective-date line for a legal record. A provision already in force has
 * no deadline, and an unknown date is said to be unknown rather than shown as
 * a date.
 */
export function describeEffect(
  change: {
    effectiveDate: string | null;
    changeKind?: string | undefined;
  },
  now: number | null = Date.now(),
): string {
  if (change.changeKind === "baseline") {
    return change.effectiveDate ? `In force since ${formatDate(change.effectiveDate)}` : "In force";
  }
  if (!change.effectiveDate) return "Effective date not stated";
  const effective = `Effective ${formatDate(change.effectiveDate)}`;
  // Until the page is live, the date alone; the countdown follows.
  return now === null ? effective : `${effective} (${describeDeadline(change.effectiveDate, now)})`;
}

/**
 * "3 min ago". `now` defaults to the current time; with `null` (not yet
 * hydrated) it gives the date instead.
 */
export function relativeTime(
  value: string | null | undefined,
  now: number | null = Date.now(),
): string {
  if (!value) return "never";
  const then = new Date(value).getTime();
  if (Number.isNaN(then)) return "never";
  if (now === null) return formatDate(value);
  const minutes = Math.round((now - then) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} d ago`;
  return formatDate(value);
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export function percent(value: number): string {
  return `${Math.round(value)}%`;
}

/** Turns a snake_case enum value into readable text without a lookup table. */
export function humanize(value: string): string {
  return value.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}
