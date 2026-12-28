/**
 * The adversarial UK contract (tests/fixtures/hard-uk-contract.txt), clause by
 * clause and end to end. The parties and terms are fictional.
 *
 * Its holiday article states the entitlement in 7.3, after a sentence about
 * the holiday year (7.1) and a booking notice period (7.2), and surrounds it
 * with carry-over, accrual, compassionate-leave and pay-in-lieu wording. The
 * same entitlement is repeated in Schedule 1. A rule that reads the wrong
 * sentence either stays silent (7.1) or reports the booking notice as the
 * entitlement (7.2); both have happened or nearly happened, so the scorecard
 * below pins every clause's verdict.
 */
import { readFileSync } from "node:fs";

import { beforeAll, describe, expect, it, vi } from "vitest";

// signUp sets the session cookie, which needs a live HTTP request. Only that
// write is replaced; every other request helper is the real one.
vi.mock("@tanstack/react-start/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start/server")>()),
  setCookie: vi.fn(),
}));

import { ensureBootstrapped } from "@/server/bootstrap";
import { signUp } from "@/server/auth/service";
import { getDb } from "@/server/db/driver";
import { JURISDICTION_PACKS, getRule } from "@/server/compliance/registry";
import {
  readDaysPerWeek,
  type ContractContext,
  type Finding,
  type RegulationRule,
} from "@/server/compliance/rules";
import { parseSections, type ParsedSection } from "@/server/documents/sections";
import { createContractWithVersion } from "@/server/domain/contracts";
import { createEmployee } from "@/server/domain/employees";

const LEAVE_KEY = "gb.wtr.annual-leave-minimum";
const NOTICE_KEY = "gb.era.minimum-notice";

/** Upload extraction turns CRLF into LF; a Windows checkout may have CRLF. */
const FIXTURE = readFileSync(
  new URL("./fixtures/hard-uk-contract.txt", import.meta.url),
  "utf8",
).replace(/\r\n?/g, "\n");

const WITHOUT_SCHEDULE = FIXTURE.slice(0, FIXTURE.indexOf("SCHEDULE 1 -"));

/** Article 7 pointing to the schedule instead of stating the figure itself. */
const REFERENCE_ONLY = FIXTURE.replace(
  /^7\.3 .*$/m,
  "7.3 The Employee's holiday entitlement is as stated in Schedule 1.",
);

function rule(key: string): RegulationRule {
  const found = getRule(key);
  if (!found) throw new Error(`rule ${key} missing`);
  return found;
}

function contextFor(text: string): ContractContext {
  return {
    contractId: "con_fixture",
    employeeId: "emp_fixture",
    employeeName: "Jordan Ellis",
    jobTitle: "Operations Analyst",
    countryCode: "GB",
    subdivisionCode: "GB-ENG",
    entityName: "Halden & Rowe Limited",
    employmentType: "permanent",
    contractType: "Permanent — Part time",
    termMonths: null,
    weeklyHours: 30,
    startDate: "2025-09-01",
    organizationHeadcount: 40,
    countryHeadcount: 40,
    daysPerWeek: readDaysPerWeek(text),
  };
}

function sectionOf(sections: ParsedSection[], headingStart: string): ParsedSection {
  const found = sections.find((section) => section.heading.startsWith(headingStart));
  if (!found) throw new Error(`no section starting "${headingStart}"`);
  return found;
}

function evaluate(key: string, section: ParsedSection, text: string): Finding | null {
  return rule(key).evaluate(section, contextFor(text));
}

/**
 * 7.2 is a booking notice period; it must never be reported as the entitlement.
 * A finding that could not read the entitlement quotes the whole clause, 7.2
 * included, so for those only the explanation is checked.
 */
function expectNoBookingNotice(finding: Finding | null) {
  const BOOKING = /fourteen|\b14\b|in advance/i;
  expect(finding?.explanation ?? "").not.toMatch(BOOKING);
  if (finding?.findingType !== "needs_information") {
    expect(finding?.affectedText ?? "").not.toMatch(BOOKING);
  }
}

describe("hard UK contract — clause scorecard", () => {
  const sections = parseSections(FIXTURE);

  it("reads the four-day working pattern", () => {
    expect(readDaysPerWeek(FIXTURE)).toBe(4);
    expect(readDaysPerWeek(WITHOUT_SCHEDULE)).toBe(4);
  });

  it("Article 7: flags 7.3's 20 days against 22.4 for a four-day week", () => {
    const article = sectionOf(sections, "ARTICLE 7 ");
    expect(article.category).toBe("leave");

    const finding = evaluate(LEAVE_KEY, article, FIXTURE);
    expect(finding?.findingType).toBe("discrepancy");
    expect(finding?.affectedText).toMatch(/^7\.3 The Employee is entitled to twenty \(20\) days/);
    expect(finding?.explanation).toMatch(/gives 20 days of paid annual leave/);
    expect(finding?.explanation).toMatch(/4-day week/);
    expect(finding?.explanation).toMatch(/22\.4 days/);
    expect(finding?.explanation).toMatch(/2\.4 days below/);
    expect(finding?.explanation).toMatch(/Working Time Regulations 1998/);
    expectNoBookingNotice(finding);
  });

  it("Schedule 1: flags the same entitlement in the particulars", () => {
    const schedule = sectionOf(sections, "SCHEDULE 1");
    expect(schedule.category).toBe("leave");

    const finding = evaluate(LEAVE_KEY, schedule, FIXTURE);
    expect(finding?.findingType).toBe("discrepancy");
    expect(finding?.affectedText).toMatch(/^Holiday entitlement: twenty \(20\) days/);
    expect(finding?.explanation).toMatch(/22\.4 days/);
    expectNoBookingNotice(finding);
  });

  it("Article 8: a sickness clause that mentions holiday raises nothing", () => {
    expect(evaluate(LEAVE_KEY, sectionOf(sections, "ARTICLE 8 "), FIXTURE)).toBeNull();
  });

  it("Article 12: flags 12.3, not 12.4 (gross misconduct) or 12.1 (employee's notice)", () => {
    const article = sectionOf(sections, "ARTICLE 12 ");
    const finding = evaluate(NOTICE_KEY, article, FIXTURE);
    expect(finding?.findingType).toBe("discrepancy");
    expect(finding?.affectedText).toMatch(/^12\.3 /);
    expect(finding?.affectedText).not.toMatch(/misconduct|12\.4|12\.1/);
  });

  /*
   * KNOWN GAP — tracked here, not fixed. Clause 12.2 (two weeks' notice) is a
   * second, independent breach once the employee has three or more complete
   * years of service (the statutory minimum is then one week per year). The
   * notice rule reports only the shortest employer notice in a clause, and the
   * product opens one issue per provision per contract, so 12.3's three days
   * mask 12.2 completely: nothing in the finding mentions it.
   *
   * When the rule learns to report every breaching sentence, this test fails on
   * purpose. Update it to assert that 12.2 is reported too.
   */
  it("KNOWN GAP: 12.2's two-week breach is masked by 12.3 after three years' service", () => {
    const article = sectionOf(sections, "ARTICLE 12 ");
    // Fixed in the past, so the service is at least five years whenever this runs.
    const longService = { ...contextFor(FIXTURE), startDate: "2021-09-01" };
    const notice = rule(NOTICE_KEY);

    // 12.2 on its own is a breach: the trap is real.
    const clause122 = article.body.split("\n").find((line) => line.startsWith("12.2 "));
    expect(clause122).toMatch(/two \(2\) weeks' written notice/);
    const alone = notice.evaluate({ ...article, body: clause122 ?? "" }, longService);
    expect(alone?.findingType).toBe("discrepancy");
    expect(alone?.affectedText).toMatch(/^12\.2 /);

    // In the full clause only 12.3 is reported; 12.2 is never mentioned.
    const finding = notice.evaluate(article, longService);
    expect(finding?.findingType).toBe("discrepancy");
    expect(finding?.affectedText).toMatch(/^12\.3 /);
    expect(`${finding?.affectedText} ${finding?.explanation}`).not.toMatch(/12\.2|two \(2\) weeks/);
  });

  it("Article 15: the non-compete raises nothing for a GB employee", () => {
    const article = sectionOf(sections, "ARTICLE 15 ");
    expect(article.category).toBe("non_compete");
    const context = contextFor(FIXTURE);
    const applicable = JURISDICTION_PACKS.flatMap((pack) => pack.rules).filter((candidate) =>
      candidate.appliesTo(context),
    );
    expect(applicable.map((candidate) => candidate.key).sort()).toEqual([NOTICE_KEY, LEAVE_KEY]);
    for (const candidate of applicable) expect(candidate.evaluate(article, context)).toBeNull();
  });

  it("with Schedule 1 deleted, Article 7 is still flagged", () => {
    const remaining = parseSections(WITHOUT_SCHEDULE);
    expect(remaining.some((section) => section.heading.startsWith("SCHEDULE"))).toBe(false);

    const finding = evaluate(LEAVE_KEY, sectionOf(remaining, "ARTICLE 7 "), WITHOUT_SCHEDULE);
    expect(finding?.findingType).toBe("discrepancy");
    expect(finding?.affectedText).toMatch(/^7\.3 /);
    expect(finding?.explanation).toMatch(/22\.4 days/);
    expectNoBookingNotice(finding);
  });

  it("an Article 7 that only refers to the schedule asks for the entitlement", () => {
    const finding = evaluate(
      LEAVE_KEY,
      sectionOf(parseSections(REFERENCE_ONLY), "ARTICLE 7 "),
      REFERENCE_ONLY,
    );
    expect(finding?.findingType).toBe("needs_information");
    expect(finding?.missingInformation?.[0]).toMatch(/annual leave entitlement/);
    expect(finding?.explanation).toMatch(/refer to another part of the contract/);
    expectNoBookingNotice(finding);
  });
});

/* ------------------------------------------------------- end to end --- */

interface IssueRow {
  rule_key: string;
  heading: string | null;
  affected_clause: string;
  explanation: string;
  finding_type: string;
}

let organizationId = "";
let userId = "";
let uploads = 0;

async function upload(text: string): Promise<IssueRow[]> {
  uploads += 1;
  const employeeId = await createEmployee({
    organizationId,
    name: `Jordan Ellis ${uploads}`,
    jobTitle: "Operations Analyst",
    countryCode: "GB",
    subdivisionCode: "GB-ENG",
    entityId: null,
    employmentType: "permanent",
    startDate: "2025-09-01",
  });
  const { contractId } = await createContractWithVersion({
    organizationId,
    userId,
    employeeId,
    title: `Hard UK contract ${uploads}`,
    contractType: "Permanent — Part time",
    weeklyHours: 30,
    termMonths: null,
    governingLaw: "England and Wales",
    note: "Regression fixture",
    file: { filename: "hard-uk-contract.txt", bytes: new TextEncoder().encode(text) },
  });
  return getDb().all<IssueRow>(
    `SELECT rc.rule_key, s.heading, i.affected_clause, i.explanation, i.finding_type
     FROM compliance_issues i
     JOIN regulatory_changes rc ON rc.id = i.regulatory_change_id
     LEFT JOIN contract_sections s ON s.id = i.section_id
     WHERE i.contract_id = ?
     ORDER BY rc.rule_key`,
    [contractId],
  );
}

function issue(issues: IssueRow[], key: string): IssueRow {
  const found = issues.find((row) => row.rule_key === key);
  if (!found) throw new Error(`no ${key} issue; got ${JSON.stringify(issues)}`);
  return found;
}

describe("hard UK contract — uploaded through the pipeline", () => {
  beforeAll(async () => {
    await ensureBootstrapped();
    const user = await signUp({
      organizationName: "Halden Fixture Org",
      name: "Fixture Owner",
      email: "owner@halden-fixture.example",
      password: "a-long-fixture-password-1",
    });
    organizationId = user.organizationId;
    userId = user.id;
    // No recordVerifiedProvisions and no monitoring pass: the bootstrap alone
    // must have put the UK provisions on file.
  });

  it("is assessable on day one: the bootstrap records the verified provisions without a source check", async () => {
    const db = getDb();
    const baselines = await db.all<{ rule_key: string }>(
      "SELECT DISTINCT rule_key FROM regulatory_changes WHERE change_kind = 'baseline' AND country_code = 'GB'",
    );
    expect(baselines.map((row) => row.rule_key).sort()).toEqual([LEAVE_KEY, NOTICE_KEY].sort());
    // Recorded, not checked: no run, no source check, no source marked as checked.
    expect((await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM monitoring_runs"))?.n).toBe(0);
    expect((await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM source_checks"))?.n).toBe(0);
    expect(
      (
        await db.get<{ n: number }>(
          "SELECT COUNT(*) AS n FROM regulatory_sources WHERE last_checked_at IS NOT NULL",
        )
      )?.n,
    ).toBe(0);
  });

  it("opens the leave issue on Article 7 and the notice issue on 12.3, and nothing else", async () => {
    const issues = await upload(FIXTURE);
    expect(issues.map((row) => row.rule_key)).toEqual([NOTICE_KEY, LEAVE_KEY]);

    const leave = issue(issues, LEAVE_KEY);
    expect(leave.heading).toBe("ARTICLE 7 - HOLIDAYS AND OTHER ABSENCE");
    expect(leave.finding_type).toBe("discrepancy");
    expect(leave.affected_clause).toMatch(/^7\.3 /);
    expect(leave.explanation).toMatch(/20 days[\s\S]*22\.4 days/);

    const notice = issue(issues, NOTICE_KEY);
    expect(notice.affected_clause).toMatch(/^12\.3 /);

    expect(issues.some((row) => row.heading?.startsWith("ARTICLE 15"))).toBe(false);
    for (const row of issues) {
      expect(`${row.affected_clause} ${row.explanation}`).not.toMatch(/fourteen|in advance/i);
    }
  });

  it("still opens the Article 7 issue with Schedule 1 deleted", async () => {
    const leave = issue(await upload(WITHOUT_SCHEDULE), LEAVE_KEY);
    expect(leave.heading).toBe("ARTICLE 7 - HOLIDAYS AND OTHER ABSENCE");
    expect(leave.finding_type).toBe("discrepancy");
    expect(leave.explanation).toMatch(/20 days[\s\S]*22\.4 days/);
  });

  it("reports the schedule's breach rather than Article 7's unreadable reference", async () => {
    // Article 7 alone would be "information needed"; the breach in Schedule 1
    // is stronger and must not be hidden behind it.
    const leave = issue(await upload(REFERENCE_ONLY), LEAVE_KEY);
    expect(leave.heading).toBe("SCHEDULE 1 - PARTICULARS OF EMPLOYMENT");
    expect(leave.finding_type).toBe("discrepancy");
  });

  it("asks for the entitlement when no clause states it", async () => {
    const referenceOnly = REFERENCE_ONLY.slice(0, REFERENCE_ONLY.indexOf("SCHEDULE 1 -"));
    const leave = issue(await upload(referenceOnly), LEAVE_KEY);
    expect(leave.heading).toBe("ARTICLE 7 - HOLIDAYS AND OTHER ABSENCE");
    expect(leave.finding_type).toBe("needs_information");
  });
});
