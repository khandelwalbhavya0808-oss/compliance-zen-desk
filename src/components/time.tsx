/**
 * Times that are safe to server-render. Each renders text that is identical on
 * the server and during hydration, then switches to the reader's view (relative
 * to now, or in their own timezone) once the page is live. See `useNow`.
 */
import { useNow } from "@/hooks/use-now";
import { describeDeadline, describeEffect, formatDateTime, relativeTime } from "@/lib/format";

/** "3 min ago"; the date on first paint. */
export function RelativeTime({ value }: { value: string | null | undefined }) {
  const now = useNow();
  return (
    <time
      dateTime={value ?? undefined}
      title={value ? formatDateTime(value, { local: now !== null }) : undefined}
    >
      {relativeTime(value, now)}
    </time>
  );
}

/** A date and time in the reader's timezone; in UTC on first paint. */
export function DateTime({ value }: { value: string | null | undefined }) {
  const now = useNow();
  return (
    <time dateTime={value ?? undefined}>{formatDateTime(value, { local: now !== null })}</time>
  );
}

/** "Effective 4 Jan 2027 (in 21 days)"; without the countdown on first paint. */
export function Effect({
  change,
}: {
  change: { effectiveDate: string | null; changeKind?: string | undefined };
}) {
  const now = useNow();
  return <>{describeEffect(change, now)}</>;
}

/** "in 21 days", "today", "6 days ago"; the date on first paint. */
export function Deadline({ value }: { value: string | null | undefined }) {
  const now = useNow();
  return <>{describeDeadline(value, now)}</>;
}
