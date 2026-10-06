/**
 * Upload validation — step 1 of the document pipeline.
 *
 * Checks are on content, not only on the filename: an attacker controls the
 * extension and the declared MIME type, so the magic bytes decide what the file
 * actually is before anything else touches it.
 */
import { AppError } from "../core/errors";
import { env } from "../core/env";
import { ACCEPTED_EXTENSIONS } from "@/shared/uploads";

export type SupportedFormat = "pdf" | "docx" | "txt" | "md";

export interface ValidatedUpload {
  format: SupportedFormat;
  mimeType: string;
  filename: string;
  bytes: Uint8Array;
  byteSize: number;
}

const EXTENSION_FORMAT: Record<string, SupportedFormat> = {
  pdf: "pdf",
  docx: "docx",
  txt: "txt",
  md: "md",
  markdown: "md",
};

const FORMAT_MIME: Record<SupportedFormat, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
  md: "text/markdown",
};

export { ACCEPTED_EXTENSIONS };
export const MAX_UPLOAD_BYTES = env.maxUploadBytes;

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  if (bytes.length < signature.length) return false;
  return signature.every((byte, index) => bytes[index] === byte);
}

function sniff(bytes: Uint8Array): SupportedFormat | "unknown" {
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46])) return "pdf"; // %PDF
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) return "docx"; // ZIP container
  // Reject anything with NUL bytes in the first block — real text documents
  // never contain them, and it is the cheapest binary-payload check available.
  const probe = bytes.subarray(0, 1024);
  return probe.includes(0) ? "unknown" : "txt";
}

function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "document";
  return base.replace(/[^\w.\- ]+/g, "_").slice(0, 180) || "document";
}

export function validateUpload(filename: string, bytes: Uint8Array): ValidatedUpload {
  const safeName = sanitizeFilename(filename);

  if (bytes.byteLength === 0) {
    throw new AppError("validation_failed", "That file is empty.");
  }
  if (bytes.byteLength > MAX_UPLOAD_BYTES) {
    throw new AppError(
      "payload_too_large",
      `Contracts must be ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB or smaller.`,
      { details: { maxBytes: MAX_UPLOAD_BYTES, actualBytes: bytes.byteLength } },
    );
  }

  const extension = safeName.includes(".") ? (safeName.split(".").pop() ?? "").toLowerCase() : "";
  const declared = EXTENSION_FORMAT[extension];
  if (!declared) {
    throw new AppError(
      "unsupported_media",
      `Kindred reads ${ACCEPTED_EXTENSIONS.join(", ")} files. Convert the document and try again.`,
    );
  }

  const sniffed = sniff(bytes);
  if (sniffed === "unknown") {
    throw new AppError("unsupported_media", "That file does not look like a readable document.");
  }

  const textual = declared === "txt" || declared === "md";
  const matches = textual ? sniffed === "txt" : sniffed === declared;
  if (!matches) {
    throw new AppError(
      "unsupported_media",
      `The file contents do not match a .${extension} document. Re-export it and try again.`,
    );
  }

  return {
    format: declared,
    mimeType: FORMAT_MIME[declared],
    filename: safeName,
    bytes,
    byteSize: bytes.byteLength,
  };
}
