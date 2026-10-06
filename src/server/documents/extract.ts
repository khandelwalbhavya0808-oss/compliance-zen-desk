/**
 * Text extraction — step 3 of the pipeline.
 *
 * Runs on platform primitives only (`DecompressionStream`, `TextDecoder`) so it
 * works on Node and on an edge runtime without a native parser. DOCX is read
 * properly from its ZIP container; PDF extraction is best-effort over content
 * streams and reports honestly when it cannot read enough, rather than storing
 * a half-empty contract and pretending the analysis is complete.
 */
import { AppError } from "../core/errors";
import type { SupportedFormat } from "./validate";

export interface ExtractionResult {
  text: string;
  characters: number;
  method: "plaintext" | "docx-xml" | "pdf-content-stream" | "manual";
  /** Low confidence tells the pipeline to ask a human to confirm the text. */
  confidence: number;
}

const MIN_USEFUL_CHARACTERS = 200;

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

function decodePdfString(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const char = raw[i];
    if (char !== "\\") {
      out += char;
      continue;
    }
    const next = raw[i + 1];
    i += 1;
    switch (next) {
      case "n":
        out += "\n";
        break;
      case "r":
        out += "\r";
        break;
      case "t":
        out += "\t";
        break;
      case "b":
      case "f":
        out += " ";
        break;
      case "(":
      case ")":
      case "\\":
        out += next;
        break;
      default: {
        if (next && next >= "0" && next <= "7") {
          const octal = raw.slice(i, i + 3).match(/^[0-7]{1,3}/)?.[0] ?? next;
          i += octal.length - 1;
          out += String.fromCharCode(parseInt(octal, 8));
        } else if (next) {
          out += next;
        }
      }
    }
  }
  return out;
}

/** Pulls the literal strings out of a PDF content stream's text operators. */
function contentStreamToText(content: string): string {
  let out = "";
  const operator = /\((?:\\.|[^\\()])*\)|\bTJ\b|\bTj\b|\bTd\b|\bTD\b|\bT\*\b|\bET\b/gs;
  let pendingStrings: string[] = [];

  for (const match of content.matchAll(operator)) {
    const token = match[0];
    if (token.startsWith("(")) {
      pendingStrings.push(decodePdfString(token.slice(1, -1)));
      continue;
    }
    if (token === "Tj" || token === "TJ") {
      out += pendingStrings.join("");
      pendingStrings = [];
      continue;
    }
    // Positioning operators end a visual line.
    pendingStrings = [];
    out += "\n";
  }
  return out;
}

async function extractPdf(bytes: Uint8Array): Promise<string> {
  const latin = new TextDecoder("latin1").decode(bytes);
  let text = "";

  const streamPattern = /stream\r?\n?/g;
  for (const match of latin.matchAll(streamPattern)) {
    const start = (match.index ?? 0) + match[0].length;
    const end = latin.indexOf("endstream", start);
    if (end === -1) continue;

    const slice = bytes.subarray(start, end);
    let content: string;
    try {
      content = new TextDecoder("latin1").decode(await inflate(slice, "deflate"));
    } catch {
      content = latin.slice(start, end);
    }
    if (!content.includes("Tj") && !content.includes("TJ")) continue;
    text += `${contentStreamToText(content)}\n`;
  }

  return text;
}

/* ------------------------------------------------------------- normalise --- */

export function normalizeExtractedText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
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
      method = "pdf-content-stream";
      break;
    default:
      throw new AppError("unsupported_media", "Unsupported document format.");
  }

  const text = normalizeExtractedText(raw);

  if (text.length < MIN_USEFUL_CHARACTERS) {
    throw new AppError(
      "extraction_failed",
      format === "pdf"
        ? "This PDF looks scanned or uses embedded fonts we cannot read. Upload a .docx or paste the contract text instead."
        : "We could not read enough text from that file to analyse it.",
      { details: { charactersFound: text.length, format } },
    );
  }

  return {
    text,
    characters: text.length,
    method,
    confidence: method === "plaintext" ? 1 : method === "docx-xml" ? 0.95 : 0.7,
  };
}

export function acceptManualText(text: string): ExtractionResult {
  const normalized = normalizeExtractedText(text);
  if (normalized.length < MIN_USEFUL_CHARACTERS) {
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
