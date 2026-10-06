/**
 * Clause segmentation and classification — step 4 of the pipeline.
 *
 * Employment contracts across Europe are structured but not standardised:
 * "§ 4 Arbeitszeit", "Article 3 — Probationary Period" and "12. Sick Leave" all
 * introduce a clause. The splitter recognises those heading shapes, then a
 * weighted keyword model in English, German, Spanish, Dutch and French assigns
 * each clause to a category. The applicability engine works off these
 * categories, so this is the join between a document and a regulation.
 */
import { newId } from "../core/ids";
import { CLAUSE_CATEGORIES, type ClauseCategory } from "@/shared/types";

export interface ParsedSection {
  id: string;
  category: ClauseCategory;
  heading: string;
  body: string;
  ordinal: number;
  charStart: number;
  charEnd: number;
  confidence: number;
}

/**
 * Weighted vocabulary per clause category. Weights matter because contracts
 * mention salary inside a termination clause and hours inside a leave clause —
 * the highest total wins rather than the first match.
 */
const VOCABULARY: Record<Exclude<ClauseCategory, "other">, Array<[string, number]>> = {
  parties: [
    ["between", 2],
    ["the employer", 3],
    ["the employee", 2],
    ["registered office", 3],
    ["arbeitgeber", 3],
    ["arbeitnehmer", 3],
    ["entre", 2],
    ["werkgever", 3],
  ],
  position: [
    ["job title", 4],
    ["position", 3],
    ["duties", 3],
    ["role", 2],
    ["reports to", 3],
    ["funktion", 3],
    ["tätigkeit", 3],
    ["puesto", 3],
    ["functie", 3],
    ["fonctions", 3],
  ],
  compensation: [
    ["salary", 5],
    ["remuneration", 5],
    ["gross annual", 4],
    ["pay", 2],
    ["bonus", 3],
    ["instalments", 2],
    ["gehalt", 5],
    ["vergütung", 5],
    ["salario", 5],
    ["retribución", 4],
    ["salaris", 5],
    ["rémunération", 5],
  ],
  working_hours: [
    ["working time", 5],
    ["working hours", 5],
    ["hours per week", 5],
    ["weekly working", 4],
    ["overtime", 3],
    ["time recording", 4],
    ["arbeitszeit", 5],
    ["überstunden", 3],
    ["jornada", 5],
    ["horas", 3],
    ["arbeidstijd", 5],
    ["werkuren", 4],
    ["durée du travail", 5],
  ],
  leave: [
    ["annual leave", 5],
    ["holiday", 4],
    ["vacation", 4],
    ["sick leave", 5],
    ["sick pay", 5],
    ["parental leave", 4],
    ["urlaub", 5],
    ["krankheit", 3],
    ["vacaciones", 5],
    ["baja", 3],
    ["verlof", 5],
    ["vakantie", 4],
    ["congés", 5],
  ],
  probation: [
    ["probation", 6],
    ["probationary", 6],
    ["trial period", 5],
    ["probezeit", 6],
    ["período de prueba", 6],
    ["proeftijd", 6],
    ["période d'essai", 6],
  ],
  termination: [
    ["termination", 5],
    ["terminate", 4],
    ["dismissal", 5],
    ["end of employment", 4],
    ["kündigung", 5],
    ["beendigung", 4],
    ["extinción", 4],
    ["despido", 5],
    ["opzegging", 5],
    ["rupture", 4],
  ],
  notice_period: [
    ["notice period", 6],
    ["months' notice", 5],
    ["weeks' notice", 5],
    ["giving notice", 3],
    ["kündigungsfrist", 6],
    ["preaviso", 6],
    ["opzegtermijn", 6],
    ["préavis", 6],
  ],
  benefits: [
    ["pension", 5],
    ["insurance", 4],
    ["health cover", 4],
    ["benefits", 4],
    ["allowance", 3],
    ["betriebliche altersvorsorge", 5],
    ["seguro", 4],
    ["pensioen", 5],
    ["mutuelle", 4],
  ],
  employee_rights: [
    ["works council", 5],
    ["collective agreement", 5],
    ["trade union", 4],
    ["equal treatment", 4],
    ["betriebsrat", 5],
    ["tarifvertrag", 5],
    ["convenio colectivo", 5],
    ["ondernemingsraad", 5],
    ["convention collective", 5],
  ],
  confidentiality: [
    ["confidential", 6],
    ["confidentiality", 6],
    ["trade secret", 5],
    ["verschwiegenheit", 6],
    ["confidencialidad", 6],
    ["geheimhouding", 6],
    ["confidentialité", 6],
  ],
  non_compete: [
    ["non-compete", 6],
    ["non compete", 6],
    ["restraint of trade", 5],
    ["competing business", 4],
    ["wettbewerbsverbot", 6],
    ["no competencia", 6],
    ["concurrentiebeding", 6],
    ["non-concurrence", 6],
  ],
  governing_law: [
    ["governing law", 6],
    ["governed by the laws", 6],
    ["jurisdiction", 4],
    ["applicable law", 5],
    ["anwendbares recht", 6],
    ["gerichtsstand", 4],
    ["legislación aplicable", 6],
    ["toepasselijk recht", 6],
    ["droit applicable", 6],
  ],
  remote_work: [
    ["remote work", 6],
    ["telework", 5],
    ["work from home", 5],
    ["hybrid working", 4],
    ["homeoffice", 5],
    ["teletrabajo", 6],
    ["thuiswerken", 6],
    ["télétravail", 6],
  ],
  data_protection: [
    ["personal data", 5],
    ["gdpr", 6],
    ["data protection", 6],
    ["datenschutz", 6],
    ["protección de datos", 6],
    ["gegevensbescherming", 6],
  ],
};

const HEADING_PATTERNS: RegExp[] = [
  /^§\s*\d+[a-z]?\.?\s+.{2,80}$/i,
  /^(article|clause|section|artikel|artículo|cláusula|paragraaf|artikel)\s+\d+[a-z]?\b.{0,80}$/i,
  /^\d{1,2}(\.\d{1,2})*[.)]\s+\S.{2,80}$/,
  /^[A-Z][A-Z0-9 ,'&()/-]{5,60}$/,
];

function looksLikeHeading(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length === 0 || trimmed.length > 90) return false;
  if (/[.;:]\s*\S/.test(trimmed) && !/^§|^\d{1,2}[.)]/.test(trimmed)) return false;
  return HEADING_PATTERNS.some((pattern) => pattern.test(trimmed));
}

export function classifySection(
  heading: string,
  body: string,
): { category: ClauseCategory; confidence: number } {
  // The heading is the strongest signal a drafter gives us, so it counts triple.
  const haystack = `${heading} ${heading} ${heading} ${body}`.toLowerCase();

  let best: { category: ClauseCategory; score: number } = { category: "other", score: 0 };
  let total = 0;

  for (const category of CLAUSE_CATEGORIES) {
    if (category === "other") continue;
    const terms = VOCABULARY[category];
    let score = 0;
    for (const [term, weight] of terms) {
      let index = haystack.indexOf(term);
      let hits = 0;
      while (index !== -1 && hits < 4) {
        score += weight;
        hits += 1;
        index = haystack.indexOf(term, index + term.length);
      }
    }
    total += score;
    if (score > best.score) best = { category, score };
  }

  if (best.score < 4) return { category: "other", confidence: 0.25 };
  const share = total > 0 ? best.score / total : 0;
  return { category: best.category, confidence: Math.min(0.99, 0.45 + share * 0.55) };
}

export function parseSections(text: string): ParsedSection[] {
  const lines = text.split("\n");
  const blocks: Array<{ heading: string; bodyLines: string[]; charStart: number }> = [];

  let offset = 0;
  let current: { heading: string; bodyLines: string[]; charStart: number } | undefined;

  for (const line of lines) {
    const lineStart = offset;
    offset += line.length + 1;

    if (looksLikeHeading(line)) {
      if (current) blocks.push(current);
      current = { heading: line.trim(), bodyLines: [], charStart: lineStart };
      continue;
    }
    if (!current) {
      current = { heading: "Preamble", bodyLines: [], charStart: lineStart };
    }
    current.bodyLines.push(line);
  }
  if (current) blocks.push(current);

  const sections: ParsedSection[] = [];
  let ordinal = 0;

  for (const block of blocks) {
    const body = block.bodyLines.join("\n").trim();
    if (body.length < 20) continue;
    const { category, confidence } = classifySection(block.heading, body);
    const charStart = block.charStart;
    sections.push({
      id: newId("sec"),
      category,
      heading: block.heading,
      body,
      ordinal,
      charStart,
      charEnd: charStart + block.heading.length + 1 + body.length,
      confidence: Number(confidence.toFixed(2)),
    });
    ordinal += 1;
  }

  return sections;
}
