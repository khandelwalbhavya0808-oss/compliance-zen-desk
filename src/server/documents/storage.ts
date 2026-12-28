/**
 * Document storage — step 2 of the pipeline.
 *
 * Original files are encrypted with AES-256-GCM before they are written, and
 * the ciphertext is addressed by an opaque storage key. Nothing serves a file
 * by path: retrieval always goes through `readDocument`, which requires the
 * organisation id of the caller, so a leaked key alone reads nothing.
 *
 * Two stores implement `DocumentStore`:
 *
 *   - Supabase Storage, when SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are
 *     set: a private bucket holding only ciphertext (the IV is prepended to
 *     each object). Files never reach Supabase unencrypted, and the encryption
 *     key never leaves this server.
 *   - The database itself (`document_blobs`), for local development and tests.
 */
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";

import { getDb } from "../db/driver";
import { env } from "../core/env";
import { newId } from "../core/ids";
import { logger } from "../core/logger";
import { AppError, notFound } from "../core/errors";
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
  readonly kind: string;
  put(storageKey: string, plaintext: Uint8Array): Promise<void>;
  get(storageKey: string): Promise<Uint8Array | undefined>;
  delete(storageKey: string): Promise<void>;
}

const IV_BYTES = 12;
const TAG_BYTES = 16;

function encryptionKey(): Buffer {
  return Buffer.from(
    hkdfSync("sha256", env.appSecret, "kindred-document-salt", "document-encryption", 32),
  );
}

/** Returns IV ‖ ciphertext ‖ auth tag. */
export function encrypt(plaintext: Uint8Array): Uint8Array<ArrayBuffer> {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  return new Uint8Array(
    Buffer.concat([iv, cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]),
  );
}

export function decrypt(sealed: Uint8Array): Uint8Array {
  const payload = Buffer.from(sealed);
  const iv = payload.subarray(0, IV_BYTES);
  const authTag = payload.subarray(payload.length - TAG_BYTES);
  const ciphertext = payload.subarray(IV_BYTES, payload.length - TAG_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAuthTag(authTag);
  return new Uint8Array(Buffer.concat([decipher.update(ciphertext), decipher.final()]));
}

/** Encrypted-at-rest store backed by the database, so there is one thing to back up. */
export const databaseStore: DocumentStore = {
  kind: "database",
  async put(storageKey, plaintext) {
    const sealed = encrypt(plaintext);
    await getDb().run(
      `INSERT INTO document_blobs (storage_key, iv, data) VALUES (?, ?, ?)
       ON CONFLICT (storage_key) DO UPDATE SET iv = excluded.iv, data = excluded.data`,
      [storageKey, sealed.subarray(0, IV_BYTES), sealed.subarray(IV_BYTES)],
    );
  },

  async get(storageKey) {
    const row = await getDb().get<{ iv: Uint8Array; data: Uint8Array }>(
      "SELECT iv, data FROM document_blobs WHERE storage_key = ?",
      [storageKey],
    );
    if (!row) return undefined;
    return decrypt(Buffer.concat([Buffer.from(row.iv), Buffer.from(row.data)]));
  },

  async delete(storageKey) {
    await getDb().run("DELETE FROM document_blobs WHERE storage_key = ?", [storageKey]);
  },
};

export interface SupabaseStoreOptions {
  url: string;
  serviceRoleKey: string;
  bucket: string;
  fetch?: typeof fetch | undefined;
}

/** Supabase Storage over its REST API: no client library, one request per operation. */
export function createSupabaseStore(options: SupabaseStoreOptions): DocumentStore & {
  ensureBucket(): Promise<void>;
} {
  const base = options.url.replace(/\/+$/, "");
  const doFetch = options.fetch ?? globalThis.fetch;
  const headers = {
    authorization: `Bearer ${options.serviceRoleKey}`,
    apikey: options.serviceRoleKey,
  };
  const objectPath = (key: string) =>
    `${encodeURIComponent(options.bucket)}/${key.split("/").map(encodeURIComponent).join("/")}`;

  async function fail(action: string, response: Response): Promise<never> {
    // The response body can echo the request; only the status is logged.
    logger.error("storage.request_failed", { action, status: response.status });
    throw new AppError("internal", `Document storage ${action} failed (HTTP ${response.status}).`);
  }

  return {
    kind: "supabase",

    async put(storageKey, plaintext) {
      const response = await doFetch(`${base}/storage/v1/object/${objectPath(storageKey)}`, {
        method: "POST",
        headers: {
          ...headers,
          "content-type": "application/octet-stream",
          "x-upsert": "true",
        },
        body: encrypt(plaintext),
      });
      if (!response.ok) await fail("upload", response);
    },

    async get(storageKey) {
      const response = await doFetch(
        `${base}/storage/v1/object/authenticated/${objectPath(storageKey)}`,
        { headers },
      );
      if (response.status === 404 || response.status === 400) return undefined;
      if (!response.ok) await fail("download", response);
      return decrypt(new Uint8Array(await response.arrayBuffer()));
    },

    async delete(storageKey) {
      const response = await doFetch(
        `${base}/storage/v1/object/${encodeURIComponent(options.bucket)}`,
        {
          method: "DELETE",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ prefixes: [storageKey] }),
        },
      );
      if (!response.ok) await fail("delete", response);
    },

    /** Creates the bucket as private if it is missing; refuses to use a public one. */
    async ensureBucket() {
      const existing = await doFetch(
        `${base}/storage/v1/bucket/${encodeURIComponent(options.bucket)}`,
        { headers },
      );
      if (existing.ok) {
        const bucket = (await existing.json()) as { public?: boolean };
        if (bucket.public) {
          throw new AppError(
            "internal",
            `Storage bucket "${options.bucket}" is public. Contract files require a private bucket.`,
          );
        }
        return;
      }
      const created = await doFetch(`${base}/storage/v1/bucket`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ id: options.bucket, name: options.bucket, public: false }),
      });
      if (!created.ok) await fail("bucket creation", created);
      logger.info("storage.bucket_created", { bucket: options.bucket });
    },
  };
}

let store: DocumentStore | undefined;

export function getDocumentStore(): DocumentStore {
  if (!store) {
    store =
      env.supabaseUrl && env.supabaseServiceRoleKey
        ? createSupabaseStore({
            url: env.supabaseUrl,
            serviceRoleKey: env.supabaseServiceRoleKey,
            bucket: env.documentBucket,
          })
        : databaseStore;
  }
  return store;
}

/** Called once at startup: makes sure the configured bucket exists and is private. */
export async function prepareDocumentStore(): Promise<void> {
  const current = getDocumentStore();
  if ("ensureBucket" in current && typeof current.ensureBucket === "function") {
    await (current as ReturnType<typeof createSupabaseStore>).ensureBucket();
  }
}

/** Test hook. */
export function setDocumentStore(next: DocumentStore | undefined): void {
  store = next;
}

export async function storeDocument(
  organizationId: string,
  userId: string | null,
  upload: ValidatedUpload,
): Promise<StoredDocument> {
  const id = newId("doc");
  const storageKey = `${organizationId}/${id}`;
  const checksum = createHash("sha256").update(upload.bytes).digest("hex");
  const createdAt = new Date().toISOString();

  // The file is written before its record: a failure leaves at most an
  // unreferenced ciphertext object, never a record pointing at nothing.
  await getDocumentStore().put(storageKey, upload.bytes);
  await getDb().run(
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

function toMeta(row: DocumentRow): StoredDocument {
  return {
    id: row.id,
    filename: row.filename,
    mimeType: row.mime_type,
    byteSize: row.byte_size,
    checksum: row.checksum,
    createdAt: row.created_at,
  };
}

export async function getDocumentMeta(
  organizationId: string,
  documentId: string,
): Promise<StoredDocument> {
  const row = await getDb().get<DocumentRow>(
    "SELECT * FROM documents WHERE id = ? AND organization_id = ?",
    [documentId, organizationId],
  );
  if (!row) throw notFound("Document");
  return toMeta(row);
}

export async function readDocument(
  organizationId: string,
  documentId: string,
): Promise<{ meta: StoredDocument; bytes: Uint8Array }> {
  const row = await getDb().get<DocumentRow>(
    "SELECT * FROM documents WHERE id = ? AND organization_id = ?",
    [documentId, organizationId],
  );
  if (!row) throw notFound("Document");

  const bytes = await getDocumentStore().get(row.storage_key);
  if (!bytes) throw notFound("Document file");

  return { meta: toMeta(row), bytes };
}
