/**
 * Text extraction — step 3 of the pipeline.
 *
 * DOCX is read from its ZIP container with platform primitives
 * (`DecompressionStream`, `TextDecoder`). PDF goes through pdf.js, which
 * decodes the font encodings real contracts use. Every format must produce
 * readable text of a useful length; otherwise extraction fails with a clear
 * message rather than storing junk and pretending the analysis is complete.
 */
import { AppError } from "../core/errors";
import type { SupportedFormat } from "./validate";

export interface ExtractionResult {
  text: string;
  characters: number;
  method: "plaintext" | "docx-xml" | "pdf-text" | "manual";
  /** Low confidence tells the pipeline to ask a human to confirm the text. */
  confidence: number;
}

const MIN_USEFUL_CHARACTERS = 200;
/** Share of characters that must be ordinary text for a document to be accepted. */
const MIN_READABLE_SHARE = 0.85;
const MIN_WORDS = 40;

/**
 * True when text reads like a document: mostly letters (any script), digits,
 * whitespace and ordinary punctuation, with enough real words. Rejects the
 * byte soup a failed PDF decode produces, which can be long enough to pass a
 * length check on its own.
 */
export function isReadableText(text: string): boolean {
  if (text.length === 0) return false;
  const readable =
    text.match(/[\p{L}\p{M}\p{N}\p{Zs}\n\t.,;:!?'"‘’“”()[\]\-–—/&%€£$§@#*+=_°…•]/gu)?.length ?? 0;
  const words = text.match(/\p{L}{2,}/gu)?.length ?? 0;
  return readable / text.length >= MIN_READABLE_SHARE && words >= MIN_WORDS;
}

async function inflate(bytes: Uint8Array, format: "deflate" | "deflate-raw"): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream(format));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

/* ------------------------------------------------------------------ ZIP --- */

interface ZipEntry {
  name: string;
  method: number;
  offset: number;
  compressedSize: number;
}

function readZipDirectory(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0 && i > bytes.length - 66_000; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1)
    throw new AppError("extraction_failed", "That .docx file is not a readable archive.");

  const entryCount = view.getUint16(eocd + 10, true);
  let cursor = view.getUint32(eocd + 16, true);
  const entries: ZipEntry[] = [];

  for (let i = 0; i < entryCount && cursor + 46 <= bytes.length; i += 1) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break;
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const offset = view.getUint32(cursor + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    entries.push({ name, method, offset, compressedSize });
    cursor += 46 + nameLength + extraLength + commentLength;
  }

  return entries;
}

async function readZipEntry(bytes: Uint8Array, entry: ZipEntry): Promise<Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(entry.offset, true) !== 0x04034b50) {
    throw new AppError("extraction_failed", "That .docx file is damaged.");
  }
  const nameLength = view.getUint16(entry.offset + 26, true);
  const extraLength = view.getUint16(entry.offset + 28, true);
  const start = entry.offset + 30 + nameLength + extraLength;
  const data = bytes.subarray(start, start + entry.compressedSize);
  return entry.method === 0 ? data : inflate(data, "deflate-raw");
}

function docxXmlToText(xml: string): string {
  return xml
    .replace(/<w:tab\b[^>]*\/>/g, "\t")
    .replace(/<w:br\b[^>]*\/>/g, "\n")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

async function extractDocx(bytes: Uint8Array): Promise<string> {
  const entries = readZipDirectory(bytes);
  const main = entries.find((e) => e.name === "word/document.xml");
  if (!main) throw new AppError("extraction_failed", "That .docx file has no document body.");
  const xml = new TextDecoder().decode(await readZipEntry(bytes, main));
  return docxXmlToText(xml);
}

/* ------------------------------------------------------------------ PDF --- */

interface PdfTextItem {
  str?: unknown;
  hasEOL?: unknown;
  transform?: unknown;
}

/**
 * PDF text through pdf.js (via `unpdf`, a serverless build with no worker).
 * Real contracts come out of Word, Google Docs and browsers with CID fonts,
 * `Identity-H` encodings and `ToUnicode` maps; pdf.js decodes all of those.
 * Lines are rebuilt from pdf.js's end-of-line flags and vertical position, so
 * clause headings stay on their own lines for the section parser.
 */
async function extractPdf(bytes: Uint8Array): Promise<string> {
  const { getDocumentProxy } = await import("unpdf");
  let document: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    // pdf.js may take ownership of the buffer, so it gets a copy.
    document = await getDocumentProxy(new Uint8Array(bytes));
  } catch {
    throw new AppError(
      "extraction_failed",
      "That PDF could not be opened. It may be damaged or password-protected.",
    );
  }

  const pages: string[] = [];
  try {
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      let text = "";
      let lastY: number | null = null;
      for (const raw of content.items as PdfTextItem[]) {
        const str = typeof raw.str === "string" ? raw.str : "";
        const transform = Array.isArray(raw.transform) ? (raw.transform as unknown[]) : [];
        const y = typeof transform[5] === "number" ? transform[5] : null;
        // A move to a different baseline starts a new line even without a flag.
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 2 && !text.endsWith("\n")) {
          text += "\n";
        }
        text += str;
        if (raw.hasEOL === true) text += "\n";
        if (y !== null) lastY = y;
      }
      pages.push(text);
    }
  } finally {
    await document.loadingTask.destroy().catch(() => undefined);
  }
  return pages.join("\n\n");
}

/* ------------------------------------------------------------- normalise --- */

/**
 * Drops NUL and other control characters (keeping tab and newline). They are
 * never contract text, and left in they also hide junk from length checks.
 */
function stripControlCharacters(text: string): string {
  let out = "";
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    const control =
      (code < 0x20 && code !== 0x09 && code !== 0x0a) || (code >= 0x7f && code <= 0x9f);
    if (!control) out += char;
  }
  return out;
}

export function normalizeExtractedText(raw: string): string {
  return stripControlCharacters(raw.replace(/\r\n?/g, "\n"))
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function extractText(
  format: SupportedFormat,
  bytes: Uint8Array,
): Promise<ExtractionResult> {
  let raw: string;
  let method: ExtractionResult["method"];

  switch (format) {
    case "txt":
    case "md":
      raw = new TextDecoder("utf-8").decode(bytes);
      method = "plaintext";
      break;
    case "docx":
      raw = await extractDocx(bytes);
      method = "docx-xml";
      break;
    case "pdf":
      raw = await extractPdf(bytes);
      method = "pdf-text";
      break;
    default:
      throw new AppError("unsupported_media", "Unsupported document format.");
  }

  const text = normalizeExtractedText(raw);

  if (text.length < MIN_USEFUL_CHARACTERS || !isReadableText(text)) {
    throw new AppError(
      "extraction_failed",
      format === "pdf"
        ? "We could not read the text in this PDF. It may be a scan or image, or protected. Upload a .docx or paste the contract text instead."
        : "We could not read enough text from that file to analyse it.",
      { details: { charactersFound: text.length, format } },
    );
  }

  return {
    text,
    characters: text.length,
    method,
    confidence: method === "plaintext" ? 1 : method === "docx-xml" ? 0.95 : 0.85,
  };
}

export function acceptManualText(text: string): ExtractionResult {
  const normalized = normalizeExtractedText(text);
  if (normalized.length < MIN_USEFUL_CHARACTERS || !isReadableText(normalized)) {
    throw new AppError(
      "extraction_failed",
      "Paste the full contract text — this is too short to analyse.",
      {
        details: { charactersFound: normalized.length },
      },
    );
  }
  return { text: normalized, characters: normalized.length, method: "manual", confidence: 1 };
}
