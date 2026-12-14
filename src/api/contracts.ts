/**
 * Contract endpoints, including the upload that drives the document pipeline.
 */
import { z } from "zod";

import { mutation, query } from "./rpc";
import { authorized, authorizedMutation } from "./guard";
import { AppError } from "@/server/core/errors";
import { enforceRateLimit, RATE_LIMITS } from "@/server/core/rate-limit";
import { auditAs, listAudit } from "@/server/domain/audit";
import {
  createContractWithVersion,
  getContractSummary,
  getVersionText,
  listContractVersions,
  listContracts,
  listSections,
} from "@/server/domain/contracts";
import { listIssues } from "@/server/domain/issues";
import { ingestContractVersion } from "@/server/documents/pipeline";
import { readDocument } from "@/server/documents/storage";
import { ACCEPTED_EXTENSIONS, MAX_UPLOAD_BYTES } from "@/server/documents/validate";
import { getDb } from "@/server/db/driver";

export const listContractsFn = query
  .validator(
    z.object({
      search: z.string().trim().max(120).optional(),
      countryCode: z.string().length(2).optional(),
      status: z
        .enum(["compliant", "action_needed", "in_review", "draft", "not_assessed", "archived"])
        .optional(),
      employeeId: z.string().max(60).optional(),
    }),
  )
  .handler(async ({ data }) =>
    authorized("contracts.list", "contracts:read", (context) =>
      listContracts(context.organizationId, data),
    ),
  );

export const getContractFn = query
  .validator(z.object({ contractId: z.string().min(3).max(60) }))
  .handler(async ({ data }) =>
    authorized("contracts.get", "contracts:read", async (context) => {
      const contract = await getContractSummary(context.organizationId, data.contractId);
      const versions = await listContractVersions(context.organizationId, data.contractId);
      const current = versions.find((version) => version.isCurrent) ?? versions[0];
      return {
        contract,
        versions,
        sections: current ? listSections(context.organizationId, current.id) : [],
        issues: await listIssues(context.organizationId, { contractId: data.contractId }),
        history: (await listAudit(context.organizationId, { entityId: data.contractId, limit: 25 }))
          .entries,
      };
    }),
  );

export const getVersionFn = query
  .validator(z.object({ versionId: z.string().min(3).max(60) }))
  .handler(async ({ data }) =>
    authorized("contracts.version", "contracts:read", async (context) => ({
      text: await getVersionText(context.organizationId, data.versionId),
      sections: await listSections(context.organizationId, data.versionId),
    })),
  );

export const getUploadConstraints = query.handler(async () =>
  authorized("contracts.upload_constraints", "contracts:read", async () => ({
    acceptedExtensions: [...ACCEPTED_EXTENSIONS],
    maxBytes: MAX_UPLOAD_BYTES,
  })),
);

function formString(form: FormData, key: string): string | undefined {
  const value = form.get(key);
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function formNumber(form: FormData, key: string): number | null {
  const raw = formString(form, key);
  if (raw === undefined) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

const uploadFields = z.object({
  employeeId: z.string().min(3, "Choose an employee").max(60),
  title: z.string().trim().min(3, "Give the contract a title").max(160),
  contractType: z.string().trim().min(2, "Describe the contract type").max(80),
  note: z.string().trim().max(200).optional(),
});

function readUpload(form: FormData) {
  const fields = uploadFields.parse({
    employeeId: formString(form, "employeeId") ?? "",
    title: formString(form, "title") ?? "",
    contractType: formString(form, "contractType") ?? "",
    note: formString(form, "note"),
  });

  const file = form.get("file");
  const pastedText = formString(form, "text");

  if (!(file instanceof File) && !pastedText) {
    throw new AppError("validation_failed", "Attach a contract file or paste the contract text.", {
      fields: [{ path: "file", message: "A document is required" }],
    });
  }

  return { fields, file: file instanceof File ? file : undefined, pastedText };
}

/**
 * Upload a contract for an employee. The file itself never reaches the client
 * bundle or the log stream: it is validated, encrypted, extracted and
 * classified server-side, and only structured results come back.
 */
export const uploadContractFn = mutation
  .validator((data: unknown) => {
    // Runs on both sides of the boundary, so it stays free of server imports.
    if (!(data instanceof FormData)) throw new Error("Expected a file upload.");
    return data;
  })
  .handler(async ({ data }) =>
    authorizedMutation("contracts.upload", "contracts:upload", async (context) => {
      enforceRateLimit(RATE_LIMITS.upload, context.user.id);
      const { fields, file, pastedText } = readUpload(data);

      const result = await createContractWithVersion({
        organizationId: context.organizationId,
        userId: context.user.id,
        employeeId: fields.employeeId,
        title: fields.title,
        contractType: fields.contractType,
        weeklyHours: formNumber(data, "weeklyHours"),
        termMonths: formNumber(data, "termMonths"),
        governingLaw: formString(data, "governingLaw") ?? null,
        note: fields.note ?? "Initial contract",
        ...(file
          ? { file: { filename: file.name, bytes: new Uint8Array(await file.arrayBuffer()) } }
          : {}),
        ...(pastedText ? { text: pastedText } : {}),
      });

      await auditAs(context, {
        action: "Uploaded contract",
        entityType: "contract",
        entityId: result.contractId,
        summary: fields.title,
        metadata: {
          sections: result.ingest.sections.length,
          extraction: result.ingest.extractionMethod,
          issuesCreated: result.ingest.issuesCreated,
        },
        toVersion: result.ingest.label,
      });

      return {
        contractId: result.contractId,
        versionLabel: result.ingest.label,
        sections: result.ingest.sections,
        characters: result.ingest.characters,
        extractionMethod: result.ingest.extractionMethod,
        extractionConfidence: result.ingest.extractionConfidence,
        issuesCreated: result.ingest.issuesCreated,
      };
    }),
  );

/** Adds a new version to an existing contract — a re-signed or corrected copy. */
export const addContractVersionFn = mutation
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new Error("Expected a file upload.");
    return data;
  })
  .handler(async ({ data }) =>
    authorizedMutation("contracts.add_version", "contracts:update", async (context) => {
      enforceRateLimit(RATE_LIMITS.upload, context.user.id);

      const contractId = formString(data, "contractId");
      if (!contractId) throw new AppError("validation_failed", "Missing contract.");
      const contract = await getContractSummary(context.organizationId, contractId);

      const file = data.get("file");
      const pastedText = formString(data, "text");
      if (!(file instanceof File) && !pastedText) {
        throw new AppError("validation_failed", "Attach a document or paste the contract text.");
      }

      const result = await ingestContractVersion({
        organizationId: context.organizationId,
        userId: context.user.id,
        contractId,
        note: formString(data, "note") ?? "New version uploaded",
        origin: "upload",
        ...(file instanceof File
          ? { file: { filename: file.name, bytes: new Uint8Array(await file.arrayBuffer()) } }
          : {}),
        ...(pastedText ? { text: pastedText } : {}),
      });

      await auditAs(context, {
        action: "Uploaded new contract version",
        entityType: "contract_version",
        entityId: result.versionId,
        summary: contract.employeeName,
        metadata: { contractId, sections: result.sections.length },
        fromVersion: contract.versionLabel,
        toVersion: result.label,
      });

      return {
        versionId: result.versionId,
        label: result.label,
        issuesCreated: result.issuesCreated,
      };
    }),
  );

/**
 * Returns the stored original for download. Access is checked against the
 * caller's organisation before the blob is decrypted, and the download itself
 * is written to the audit log — who opened an employment document and when is
 * part of the record.
 */
export const downloadDocumentFn = mutation
  .validator(z.object({ documentId: z.string().min(3).max(60) }))
  .handler(async ({ data }) =>
    authorizedMutation("documents.download", "documents:download", async (context) => {
      const { meta, bytes } = await readDocument(context.organizationId, data.documentId);

      await auditAs(context, {
        action: "Downloaded contract document",
        entityType: "document",
        entityId: meta.id,
        summary: meta.filename,
        metadata: { bytes: meta.byteSize },
      });

      return {
        filename: meta.filename,
        mimeType: meta.mimeType,
        base64: Buffer.from(bytes).toString("base64"),
      };
    }),
  );

/** Employees who do not yet have a contract on file — the upload form's options. */
export const listUncontractedEmployeesFn = query.handler(async () =>
  authorized(
    "contracts.uncontracted",
    "contracts:upload",
    async (context) =>
      await getDb().all<{ id: string; name: string; country_code: string; job_title: string }>(
        `SELECT e.id, e.name, e.country_code, e.job_title
       FROM employees e
       WHERE e.organization_id = ? AND e.status = 'active'
         AND NOT EXISTS (
           SELECT 1 FROM contracts c
           WHERE c.employee_id = e.id AND c.status != 'archived' AND c.current_version_id IS NOT NULL
         )
       ORDER BY e.name`,
        [context.organizationId],
      ),
  ),
);
