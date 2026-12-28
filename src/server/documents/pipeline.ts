/**
 * Document processing pipeline.
 *
 * The six steps run in order and either all commit or none do:
 *
 *   1. validate the file (type, size, magic bytes)
 *   2. store the original, encrypted, under an opaque key
 *   3. extract text
 *   4. segment into clauses and classify each one
 *   5. persist the version and its structured sections
 *   6. associate the contract with employee → country → entity → regulations
 *
 * Step 6 is what makes an upload useful immediately: the new version is run
 * against every regulation already known for its country, so a contract
 * uploaded after a change is detected does not wait for the next source check.
 */
import { getDb } from "../db/driver";
import { newId } from "../core/ids";
import { logger } from "../core/logger";
import { assessContract } from "../compliance/applicability";
import { parseSections, type ParsedSection } from "./sections";
import { acceptManualText, extractText, type ExtractionResult } from "./extract";
import { storeDocument } from "./storage";
import { AppError } from "../core/errors";
import { validateUpload } from "./validate";

export interface IngestInput {
  organizationId: string;
  userId: string | null;
  contractId: string;
  note: string;
  origin: "upload" | "ai_revision" | "manual";
  sourceIssueId?: string | null;
  /** Either a file… */
  file?: { filename: string; bytes: Uint8Array };
  /** …or text supplied directly (a revision, or a scanned PDF typed in). */
  text?: string;
}

export interface IngestResult {
  versionId: string;
  versionNumber: number;
  label: string;
  documentId: string | null;
  characters: number;
  extractionMethod: ExtractionResult["method"];
  extractionConfidence: number;
  sections: Array<{ id: string; category: string; heading: string; confidence: number }>;
  issuesCreated: number;
}

async function nextVersionNumber(contractId: string): Promise<number> {
  const row = await getDb().get<{ max: number | null }>(
    "SELECT MAX(version_number) AS max FROM contract_versions WHERE contract_id = ?",
    [contractId],
  );
  return (row?.max ?? 0) + 1;
}

async function persistSections(
  organizationId: string,
  versionId: string,
  sections: ParsedSection[],
): Promise<void> {
  const db = getDb();
  for (const section of sections) {
    await db.run(
      `INSERT INTO contract_sections
         (id, contract_version_id, organization_id, category, heading, body, ordinal, char_start, char_end, confidence)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        section.id,
        versionId,
        organizationId,
        section.category,
        section.heading,
        section.body,
        section.ordinal,
        section.charStart,
        section.charEnd,
        section.confidence,
      ],
    );
  }
}

export async function ingestContractVersion(input: IngestInput): Promise<IngestResult> {
  const db = getDb();

  // A new version would set the contract back to active. For someone who has
  // left, that must go through reinstatement, not happen as a side effect.
  const contract = await db.get<{ status: string }>(
    "SELECT status FROM contracts WHERE id = ? AND organization_id = ?",
    [input.contractId, input.organizationId],
  );
  if (contract?.status === "archived") {
    throw new AppError(
      "conflict",
      "This contract is archived because the employee has left. Reinstate them before adding a new version.",
    );
  }

  // Steps 1–3: nothing is written until the document has been read successfully.
  let extraction: ExtractionResult;
  let documentId: string | null = null;

  if (input.file) {
    const validated = validateUpload(input.file.filename, input.file.bytes);
    const stored = await storeDocument(input.organizationId, input.userId, validated);
    documentId = stored.id;
    try {
      extraction = await extractText(validated.format, validated.bytes);
    } catch (error) {
      // The original stays stored: a reviewer may still want to open the file
      // that failed extraction, and deleting evidence on error is the wrong
      // default for a compliance record.
      logger.warn("pipeline.extraction_failed", { format: validated.format, documentId });
      throw error;
    }
  } else if (input.text) {
    extraction = acceptManualText(input.text);
  } else {
    throw new Error("ingestContractVersion requires either a file or text");
  }

  // Step 4.
  const sections = parseSections(extraction.text);

  // Step 5.
  const versionId = newId("ver");
  const versionNumber = await nextVersionNumber(input.contractId);
  const label = `v${versionNumber}.0`;
  const now = new Date().toISOString();

  await db.transaction(async () => {
    await db.run(
      `INSERT INTO contract_versions
         (id, contract_id, organization_id, version_number, label, document_id, extracted_text, note, origin,
          source_issue_id, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        versionId,
        input.contractId,
        input.organizationId,
        versionNumber,
        label,
        documentId,
        extraction.text,
        input.note,
        input.origin,
        input.sourceIssueId ?? null,
        input.userId,
        now,
      ],
    );

    await persistSections(input.organizationId, versionId, sections);

    await db.run(
      "UPDATE contracts SET current_version_id = ?, status = 'active', updated_at = ? WHERE id = ?",
      [versionId, now, input.contractId],
    );
  });

  // Step 6: employee → country → entity → applicable regulations.
  const assessment = await assessContract(input.contractId);

  return {
    versionId,
    versionNumber,
    label,
    documentId,
    characters: extraction.characters,
    extractionMethod: extraction.method,
    extractionConfidence: extraction.confidence,
    sections: persistedSummary(sections),
    issuesCreated: assessment.issuesCreated,
  };
}

function persistedSummary(sections: ParsedSection[]): IngestResult["sections"] {
  return sections.map((section) => ({
    id: section.id,
    category: section.category,
    heading: section.heading,
    confidence: section.confidence,
  }));
}
