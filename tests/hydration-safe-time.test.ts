/**
 * Server-rendered text must equal the browser's first render, or React throws
 * the HTML away ("Hydration failed …"). Text derived from "now" or from the
 * runtime's timezone therefore renders a stable value first — on the server and
 * during hydration — and the live value only once the page is running.
 */
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

type Format = typeof import("@/lib/format");
type Time = typeof import("@/components/time");

let format: Format;
let time: Time;
const savedTz = process.env["TZ"];

beforeAll(async () => {
  // A timezone far from UTC, so anything still timezone-dependent shows.
  process.env["TZ"] = "America/Los_Angeles";
  vi.resetModules();
  format = await import("@/lib/format");
  time = await import("@/components/time");
});

afterAll(() => {
  if (savedTz === undefined) delete process.env["TZ"];
  else process.env["TZ"] = savedTz;
  vi.resetModules();
});

const NOW = Date.parse("2026-12-14T12:00:00Z");

describe("format helpers", () => {
  it("format calendar dates the same in every timezone", () => {
    // Midnight UTC is still the previous evening in Los Angeles.
    expect(format.formatDate("2026-12-05")).toBe("5 Dec 2026");
    expect(format.formatDate("2026-12-05T00:30:00Z")).toBe("5 Dec 2026");
  });

  it("format instants in labelled UTC unless asked for local time", () => {
    expect(format.formatDateTime("2026-12-14T19:44:00Z")).toBe("14 Dec 2026, 19:44 UTC");
    expect(format.formatDateTime("2026-12-14T19:44:00Z", { local: true })).toBe(
      "14 Dec 2026, 11:44",
    );
  });

  it("give stable values while the page is not yet live (now = null)", () => {
    expect(format.relativeTime("2026-12-14T11:58:00Z", null)).toBe("14 Dec 2026");
    expect(format.describeDeadline("2027-01-04", null)).toBe("4 Jan 2027");
    expect(format.daysUntil("2027-01-04", null)).toBeNull();
    expect(format.describeEffect({ effectiveDate: "2027-01-04" }, null)).toBe(
      "Effective 4 Jan 2027",
    );
  });

  it("give the relative values once the time is known", () => {
    expect(format.relativeTime("2026-12-14T11:58:00Z", NOW)).toBe("2 min ago");
    expect(format.relativeTime("2026-12-14T09:00:00Z", NOW)).toBe("3 h ago");
    expect(format.describeDeadline("2027-01-04", NOW)).toBe("in 21 days");
    expect(format.describeDeadline("2026-12-05", NOW)).toBe("9 days ago");
    expect(format.describeEffect({ effectiveDate: "2027-01-04" }, NOW)).toBe(
      "Effective 4 Jan 2027 (in 21 days)",
    );
    expect(
      format.describeEffect({ effectiveDate: "2020-01-01", changeKind: "baseline" }, NOW),
    ).toBe("In force since 1 Jan 2020");
  });

  it("keep their old signatures, defaulting to the current time", () => {
    const aMinuteAgo = new Date(Date.now() - 60_000).toISOString();
    expect(format.relativeTime(aMinuteAgo)).toBe("1 min ago");
    expect(format.relativeTime(null)).toBe("never");
  });
});

describe("server render of time components", () => {
  // renderToString uses the server snapshot of useNow (null) — exactly what
  // the browser's hydration render uses, so these strings are what both match.
  it("renders the date instead of a relative time", () => {
    const html = renderToString(
      createElement(time.RelativeTime, { value: "2026-12-14T11:58:00Z" }),
    );
    expect(html).toContain("14 Dec 2026");
    expect(html).not.toMatch(/ago|just now/);
  });

  it("renders an effective date without the countdown", () => {
    const html = renderToString(
      createElement(time.Effect, { change: { effectiveDate: "2027-01-04" } }),
    );
    expect(html).toBe("Effective 4 Jan 2027");
  });

  it("renders a deadline as its date", () => {
    const html = renderToString(createElement(time.Deadline, { value: "2027-01-04" }));
    expect(html).toBe("4 Jan 2027");
  });

  it("renders a timestamp in UTC, whatever the server's timezone", () => {
    const html = renderToString(createElement(time.DateTime, { value: "2026-12-14T19:44:00Z" }));
    expect(html).toContain("14 Dec 2026, 19:44 UTC");
  });
});
