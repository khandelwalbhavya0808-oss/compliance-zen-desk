/**
 * Contract text extraction. PDFs are built here in code so the tests cover the
 * encodings real contracts use: CID fonts with `Identity-H` and a `ToUnicode`
 * map (Chrome, Word, Google Docs) as well as plain literal strings.
 */
import { beforeAll, describe, expect, it } from "vitest";

import { extractText, isReadableText, normalizeExtractedText } from "@/server/documents/extract";
import { parseSections } from "@/server/documents/sections";
import { createContractWithVersion } from "@/server/domain/contracts";
import { createEmployee } from "@/server/domain/employees";
import { getDb } from "@/server/db/driver";
import { newId } from "@/server/core/ids";
import { bootstrapJurisdictions } from "@/server/compliance/monitor";
import { getRule } from "@/server/compliance/registry";
import type { ContractContext } from "@/server/compliance/rules";

const CONTRACT_LINES = [
  "EMPLOYMENT CONTRACT",
  "1. Job title and start date",
  "The Employee is employed as Operations Coordinator and will start work on 1 November 2026.",
  "2. Holiday",
  "The Employee is entitled to twenty working days of paid holiday in each holiday year,",
  "inclusive of bank holidays, to be taken at times agreed with the line manager in advance.",
  "3. Termination",
  "Either party may end the employment by giving one week's written notice to the other party.",
  "The Employer will pay the Employee for any accrued but untaken holiday on termination.",
];

/** Assembles a valid PDF from object bodies, computing the cross-reference table. */
function buildPdf(objects: string[]): Uint8Array {
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, "latin1"));
}

function stream(content: string, extra = ""): string {
  return `<< /Length ${Buffer.byteLength(content, "latin1")}${extra} >>\nstream\n${content}\nendstream`;
}

/** A PDF whose text is glyph ids (`<0001…> Tj`) decoded only through a ToUnicode map. */
function identityHPdf(lines: string[]): Uint8Array {
  const chars = [...new Set(lines.join(""))];
  const cid = new Map(chars.map((char, index) => [char, index + 1]));
  const hex = (n: number) => n.toString(16).toUpperCase().padStart(4, "0");
  const toUnicode = [
    "/CIDInit /ProcSet findresource begin",
    "12 dict begin",
    "begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
    "/CMapName /Adobe-Identity-UCS def",
    "/CMapType 2 def",
    "1 begincodespacerange",
    "<0000> <FFFF>",
    "endcodespacerange",
    `${chars.length} beginbfchar`,
    ...chars.map((char) => `<${hex(cid.get(char) ?? 0)}> <${hex(char.charCodeAt(0))}>`),
    "endbfchar",
    "endcmap",
    "CMapName currentdict /CMap defineresource pop",
    "end",
    "end",
  ].join("\n");
  const content = lines
    .map((line, index) => {
      const glyphs = [...line].map((char) => hex(cid.get(char) ?? 0)).join("");
      return `BT /F1 10 Tf 50 ${780 - index * 16} Td <${glyphs}> Tj ET`;
    })
    .join("\n");

  return buildPdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    stream(content),
    "<< /Type /Font /Subtype /Type0 /BaseFont /TestSans /Encoding /Identity-H /DescendantFonts [6 0 R] /ToUnicode 7 0 R >>",
    "<< /Type /Font /Subtype /CIDFontType2 /BaseFont /TestSans /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 8 0 R /DW 500 >>",
    stream(toUnicode),
    "<< /Type /FontDescriptor /FontName /TestSans /Flags 32 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 900 /Descent -200 /CapHeight 700 /StemV 80 >>",
  ]);
}

/** A PDF with plain literal strings in a standard font. */
function literalPdf(lines: string[]): Uint8Array {
  const escape = (text: string) => text.replace(/[\\()]/g, (char) => `\\${char}`);
  const content = lines
    .map((line, index) => `BT /F1 10 Tf 50 ${780 - index * 16} Td (${escape(line)}) Tj ET`)
    .join("\n");
  return buildPdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    stream(content),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ]);
}

describe("PDF extraction", () => {
  it("reads CID-font text through its ToUnicode map, the way Chrome and Word write PDFs", async () => {
    const result = await extractText("pdf", identityHPdf(CONTRACT_LINES));
    expect(result.method).toBe("pdf-text");
    expect(result.text).toContain("twenty working days of paid holiday");
    expect(result.text).toContain("one week's written notice");

    // Headings land on their own lines, so clauses are found and classified.
    const sections = parseSections(result.text);
    expect(sections.map((section) => section.heading)).toEqual(
      expect.arrayContaining(["1. Job title and start date", "2. Holiday", "3. Termination"]),
    );
    expect(sections.find((section) => section.heading === "2. Holiday")?.category).toBe("leave");
  });

  it("still reads plain literal-string PDFs", async () => {
    const result = await extractText("pdf", literalPdf(CONTRACT_LINES));
    expect(result.text).toContain("Operations Coordinator");
    expect(parseSections(result.text).length).toBeGreaterThanOrEqual(3);
  });

  it("rejects a PDF with no readable text, such as a scan", async () => {
    const empty = buildPdf([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R >>",
      stream("0 0 m 100 100 l S"),
    ]);
    await expect(extractText("pdf", empty)).rejects.toThrow(/could not read the text/);
  });

  it("rejects a PDF that decodes to junk", async () => {
    const junkLines = Array.from({ length: 12 }, (_, line) =>
      Array.from({ length: 60 }, (_, i) =>
        String.fromCharCode(0xa1 + ((line * 7 + i * 13) % 90)),
      ).join(""),
    );
    await expect(extractText("pdf", literalPdf(junkLines))).rejects.toThrow(
      /could not read the text/,
    );
  });

  it("rejects a file that is not really a PDF", async () => {
    const bytes = new Uint8Array(Buffer.from("%PDF-1.4\nthis is not a pdf at all, just text"));
    await expect(extractText("pdf", bytes)).rejects.toThrow();
  });
});

describe("readability check", () => {
  it("accepts ordinary contract text in several languages", () => {
    const english = CONTRACT_LINES.join("\n").repeat(2);
    const german =
      "Der Arbeitnehmer erhält einen jährlichen Urlaub von dreißig Arbeitstagen. Die Kündigungsfrist beträgt drei Monate zum Monatsende. ".repeat(
        5,
      );
    expect(isReadableText(english)).toBe(true);
    expect(isReadableText(german)).toBe(true);
  });

  it("rejects byte soup even when it is long", () => {
    const soup = Array.from({ length: 900 }, (_, i) => String.fromCharCode(0x80 + (i % 120))).join(
      "",
    );
    expect(isReadableText(soup)).toBe(false);
  });

  it("strips NUL and control characters that can hide junk from length checks", () => {
    expect(normalizeExtractedText("Clause\u0000 one\u0007\nnext")).toBe("Clause one\nnext");
  });
});

describe("failed uploads", () => {
  let organizationId = "";
  let employeeId = "";
  let userId = "";

  beforeAll(async () => {
    await bootstrapJurisdictions();
    organizationId = newId("org");
    const now = new Date().toISOString();
    await getDb().run(
      `INSERT INTO organizations (id, name, slug, plan, is_demo, created_at, updated_at)
       VALUES (?, 'Upload Test GmbH', ?, 'trial', 0, ?, ?)`,
      [organizationId, `upload-${organizationId}`, now, now],
    );
    userId = newId("usr");
    await getDb().run(
      `INSERT INTO users (id, organization_id, name, email, role, status, created_at, updated_at)
       VALUES (?, ?, 'Uploader', ?, 'hr', 'active', ?, ?)`,
      [userId, organizationId, `${userId}@test.example`, now, now],
    );
    employeeId = await createEmployee({
      organizationId,
      name: "Test Person",
      jobTitle: "Analyst",
      countryCode: "DE",
      entityId: null,
      employmentType: "permanent",
      startDate: null,
    });
  });

  it("leave no empty contract behind, so the employee can be offered again", async () => {
    const junk = new Uint8Array(Buffer.from("%PDF-1.4\nnot really a pdf"));
    await expect(
      createContractWithVersion({
        organizationId,
        userId,
        employeeId,
        title: "Employment contract",
        contractType: "Permanent",
        weeklyHours: 40,
        termMonths: null,
        governingLaw: null,
        note: "Initial contract",
        file: { filename: "contract.pdf", bytes: junk },
      }),
    ).rejects.toThrow();

    const contracts = await getDb().get<{ count: number }>(
      "SELECT COUNT(*) AS count FROM contracts WHERE employee_id = ?",
      [employeeId],
    );
    expect(contracts?.count).toBe(0);

    // A readable upload for the same employee then succeeds.
    const created = await createContractWithVersion({
      organizationId,
      userId,
      employeeId,
      title: "Employment contract",
      contractType: "Permanent",
      weeklyHours: 40,
      termMonths: null,
      governingLaw: null,
      note: "Initial contract",
      file: { filename: "contract.pdf", bytes: identityHPdf(CONTRACT_LINES) },
    });
    expect(created.ingest.sections.length).toBeGreaterThanOrEqual(3);
  });
});

describe("UK notice rule on real-world wording", () => {
  it("finds an employer's no-notice clause that follows the employee's notice sentence", () => {
    const rule = getRule("gb.era.minimum-notice");
    const context: ContractContext = {
      contractId: "c",
      employeeId: "e",
      employeeName: "Test",
      jobTitle: "Analyst",
      countryCode: "GB",
      subdivisionCode: "GB-ENG",
      entityName: "Test Ltd",
      employmentType: "permanent",
      contractType: "Permanent",
      termMonths: null,
      weeklyHours: 40,
      startDate: "2026-10-28",
      organizationHeadcount: 10,
      countryHeadcount: 1,
      daysPerWeek: 5,
    };
    const finding = rule?.evaluate(
      {
        id: "s",
        category: "termination",
        heading: "11. Termination",
        body: "11.1 The Employee must give the Employer three (3) months’ written notice\nto end the employment.\n11.2 The Employer may end the employment at any time with immediate\neffect, without notice and without payment in lieu of notice.",
      },
      context,
    );
    expect(finding?.findingType).toBe("discrepancy");
    expect(finding?.affectedText).toMatch(/^11\.2 The Employer may end the employment/);
  });
});
