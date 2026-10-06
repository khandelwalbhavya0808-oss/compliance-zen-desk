/**
 * Document storage — step 2 of the pipeline.
 *
 * Original files are encrypted with AES-256-GCM before they are written, and
 * the ciphertext is addressed by an opaque storage key. Nothing serves a file
 * by path: retrieval always goes through `readDocument`, which requires the
 * organisation id of the caller, so a leaked key alone reads nothing.
 *
 * `DocumentStore` is the seam for object storage (S3, R2) later — the domain
 * layer only ever sees ids.
 */
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";

import { getDb } from "../db/driver";
import { env } from "../core/env";
import { newId } from "../core/ids";
import { notFound } from "../core/errors";
import type { ValidatedUpload } from "./validate";

export interface StoredDocument {
  id: string;
  filename: string;
  mimeType: string;
  byteSize: number;
  checksum: string;
  createdAt: string;
}

export interface DocumentStore {
  put(storageKey: string, plaintext: Uint8Array): void;
  get(storageKey: string): Uint8Array | undefined;
  delete(storageKey: string): void;
}

function encryptionKey(): Buffer {
  return Buffer.from(
    hkdfSync("sha256", env.appSecret, "kindred-document-salt", "document-encryption", 32),
  );
}

/** Encrypted-at-rest store backed by the database, so there is one thing to back up. */
const databaseStore: DocumentStore = {
  put(storageKey, plaintext) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
    const ciphertext = Buffer.concat([
      cipher.update(plaintext),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    getDb().run("INSERT OR REPLACE INTO document_blobs (storage_key, iv, data) VALUES (?, ?, ?)", [
      storageKey,
      new Uint8Array(iv),
      new Uint8Array(ciphertext),
    ]);
  },

  get(storageKey) {
    const row = getDb().get<{ iv: Uint8Array; data: Uint8Array }>(
      "SELECT iv, data FROM document_blobs WHERE storage_key = ?",
      [storageKey],
    );
    if (!row) return undefined;

    const payload = Buffer.from(row.data);
    const authTag = payload.subarray(payload.length - 16);
    const ciphertext = payload.subarray(0, payload.length - 16);
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(row.iv));
    decipher.setAuthTag(authTag);
    return new Uint8Array(Buffer.concat([decipher.update(ciphertext), decipher.final()]));
  },

  delete(storageKey) {
    getDb().run("DELETE FROM document_blobs WHERE storage_key = ?", [storageKey]);
  },
};

const store: DocumentStore = databaseStore;

export function storeDocument(
  organizationId: string,
  userId: string | null,
  upload: ValidatedUpload,
): StoredDocument {
  const id = newId("doc");
  const storageKey = `${organizationId}/${id}`;
  const checksum = createHash("sha256").update(upload.bytes).digest("hex");
  const createdAt = new Date().toISOString();

  store.put(storageKey, upload.bytes);
  getDb().run(
    `INSERT INTO documents
       (id, organization_id, filename, mime_type, byte_size, checksum, storage_key, encryption, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'aes-256-gcm', ?, ?)`,
    [
      id,
      organizationId,
      upload.filename,
      upload.mimeType,
      upload.byteSize,
      checksum,
      storageKey,
      userId,
      createdAt,
    ],
  );

  return {
    id,
    filename: upload.filename,
    mimeType: upload.mimeType,
    byteSize: upload.byteSize,
    checksum,
    createdAt,
  };
}

interface DocumentRow {
  id: string;
  organization_id: string;
  filename: string;
  mime_type: string;
  byte_size: number;
  checksum: string;
  storage_key: string;
  created_at: string;
}

export function getDocumentMeta(organizationId: string, documentId: string): StoredDocument {
  const row = getDb().get<DocumentRow>(
    "SELECT * FROM documents WHERE id = ? AND organization_id = ?",
    [documentId, organizationId],
  );
  if (!row) throw notFound("Document");
  return {
    id: row.id,
    filename: row.filename,
    mimeType: row.mime_type,
    byteSize: row.byte_size,
    checksum: row.checksum,
    createdAt: row.created_at,
  };
}

export function readDocument(
  organizationId: string,
  documentId: string,
): { meta: StoredDocument; bytes: Uint8Array } {
  const row = getDb().get<DocumentRow>(
    "SELECT * FROM documents WHERE id = ? AND organization_id = ?",
    [documentId, organizationId],
  );
  if (!row) throw notFound("Document");

  const bytes = store.get(row.storage_key);
  if (!bytes) throw notFound("Document file");

  return {
    meta: {
      id: row.id,
      filename: row.filename,
      mimeType: row.mime_type,
      byteSize: row.byte_size,
      checksum: row.checksum,
      createdAt: row.created_at,
    },
    bytes,
  };
}
