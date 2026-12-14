/**
 * Germany rule pack.
 *
 * Covers two obligations that reach into contract wording: the electronic
 * working-time record under the amended Arbeitszeitgesetz, and the written
 * statement of the dismissal-challenge procedure under the Nachweisgesetz.
 */
import { mentions, sentenceContaining, type JurisdictionPack, type RegulationRule } from "../rules";
import { germanyOfficialSources } from "./european-registries";

const TIME_RECORDING_TERMS = [
  "time-recording",
  "time recording",
  "record the start",
  "records the start",
  "recording system",
  "electronic record",
  "zeiterfassung",
  "erfassung der arbeitszeit",
];

const timeRecording: RegulationRule = {
  key: "de.arbzg.time-recording",
  countryCode: "DE",
  topic: "Working time recording",
  severity: "high",
  clauseCategories: ["working_hours"],
  contractImpact: "clause_change",
  requirements: [
    "Start, end and duration of daily working time must be recorded electronically on the day the work is performed.",
    "The employment contract must name the recording system and who is responsible for maintaining it.",
    "Trust-based working time remains permitted only where the recording obligation is still met.",
  ],
  appliesTo: (context) => context.countryCode === "DE" && context.employmentType !== "contractor",
  evaluate: (clause) => {
    if (mentions(clause.body, TIME_RECORDING_TERMS)) return null;
    return {
      // Prefer the trust-based-hours sentence: that is the wording the
      // recording duty replaces, not the statement of contractual hours.
      affectedText: sentenceContaining(clause.body, /manage|trust|flexib|eigenverantwortlich/i),
      explanation:
        "The clause sets weekly hours but never states that daily working time is recorded, names no recording system, and assigns responsibility for the record to neither party. From the effective date the contract can no longer evidence compliance in a labour inspection.",
    };
  },
  remediate: (clause, context, finding) => {
    const hours = context.weeklyHours ?? 40;
    const proposedClause = clause.body.replace(
      finding.affectedText,
      `The Employee records the start, end and duration of daily working time on the same working day in the Company's electronic time-recording system, and may arrange those hours flexibly in agreement with their manager provided the recording obligation is met. The Company is responsible for storing those records for the statutory retention period.`,
    );
    return {
      proposedClause,
      recommendedChange:
        "Replace the trust-based hours sentence with wording that names the electronic recording system, requires same-day recording and assigns record retention to the Company.",
      reasoning:
        "The amendment makes the daily electronic record the employer's duty and requires the contract to describe it. Keeping the flexibility sentence preserves the existing working arrangement while adding the recording obligation the statute now requires.",
      assumptions: [
        "The Company operates an electronic time-recording system the Employee can access.",
        `Contractual weekly hours remain ${hours} and are stated elsewhere in the clause.`,
      ],
      confidence: 0.86,
    };
  },
};

const DISMISSAL_PROCEDURE_TERMS = [
  "three weeks",
  "labour court",
  "labor court",
  "kündigungsschutzklage",
  "arbeitsgericht",
  "unfair dismissal claim",
];

const dismissalProcedure: RegulationRule = {
  key: "de.nachweisg.dismissal-procedure",
  countryCode: "DE",
  topic: "Written statement of terms",
  severity: "medium",
  clauseCategories: ["notice_period", "termination"],
  contractImpact: "clause_change",
  requirements: [
    "The written statement of terms must set out the procedure to be followed on termination by either party.",
    "It must state the time limit for bringing an unfair-dismissal claim before the labour court.",
    "The statement must be provided in writing; electronic form alone is not sufficient for this item.",
  ],
  appliesTo: (context) => context.countryCode === "DE" && context.employmentType !== "contractor",
  evaluate: (clause) => {
    if (mentions(clause.body, DISMISSAL_PROCEDURE_TERMS)) return null;
    return {
      affectedText: sentenceContaining(clause.body, /notice|terminat|kündig/i),
      explanation:
        "The clause states the notice period but not the procedure that follows a termination, and does not mention the three-week deadline for bringing a claim before the labour court. The amended Nachweisgesetz requires both in the written statement of terms.",
    };
  },
  remediate: (clause) => ({
    proposedClause: `${clause.body.trim()}\n\nNotice of termination by either party must be given in writing. Where the Employee wishes to challenge a termination, an action must be brought before the competent labour court (Arbeitsgericht) within three weeks of receiving the written notice; after that period the termination is treated as effective.`,
    recommendedChange:
      "Append the termination procedure and the three-week labour-court deadline to the existing notice clause, leaving the notice periods themselves unchanged.",
    reasoning:
      "The obligation is informational: the notice periods already agreed remain valid, so the compliant route is to add the missing procedural statement rather than renegotiate the clause.",
    assumptions: [
      "The agreed notice periods themselves already meet the statutory minimum.",
      "The competent court is the labour court for the Employee's place of work.",
    ],
    confidence: 0.81,
  }),
};

export const germanyPack: JurisdictionPack = {
  countryCode: "DE",
  name: "Germany",
  rulePackVersion: "de-2026.09",
  rules: [timeRecording, dismissalProcedure],
  sources: [
    ...germanyOfficialSources,
    {
      key: "de-bgbl",
      sourceName: "Bundesgesetzblatt Teil I",
      sourceUrl: "https://www.recht.bund.de/bgbl/1",
      sourceType: "official_gazette",
      connector: "static_feed",
      language: "de",
      accessNotes:
        "Bundled sample feed for the demonstration workflow. Its entries are illustrative and were not retrieved from this site; the official sources for this country are registered separately.",
      entries: [
        {
          externalId: "bgbl-2026-arbzg-amendment",
          ruleKey: "de.arbzg.time-recording",
          topic: "Working time recording",
          title: "Working Time Act — electronic recording of daily hours",
          description:
            "Employers must record the start, end and duration of daily working time electronically on the day the work is performed. Employment contracts must state how hours are recorded and who is responsible for the record.",
          sourceReference: "Arbeitszeitgesetz (ArbZG) amendment, Bundesgesetzblatt I 2026",
          severity: "high",
          requirements: timeRecording.requirements,
          publishedDaysAgo: 29,
          effectiveInDays: 21,
        },
        {
          externalId: "bgbl-2026-nachweisg-dismissal",
          ruleKey: "de.nachweisg.dismissal-procedure",
          topic: "Written statement of terms",
          title: "Nachweisgesetz — termination procedure must be stated in writing",
          description:
            "The written statement of employment terms must describe the procedure applying to termination by either party and state the three-week deadline for bringing an unfair-dismissal claim before the labour court.",
          sourceReference: "Nachweisgesetz § 2 Abs. 1, amendment 2026",
          severity: "medium",
          requirements: dismissalProcedure.requirements,
          // Published today: the demo's monitoring run finds this one.
          publishedDaysAgo: 0,
          effectiveInDays: 112,
        },
      ],
    },
  ],
};
