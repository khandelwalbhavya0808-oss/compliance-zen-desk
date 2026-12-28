/**
 * The data layer: the async driver (on whichever engine DATABASE_URL selects —
 * SQLite under `npm test`, Postgres under `npm run test:postgres`), the
 * Postgres lock-down of Supabase's public API, and the Supabase Storage
 * adapter for contract files. Storage is exercised through an injected fetch.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { getDb, toPostgresDdl, toPostgresPlaceholders } from "@/server/db/driver";
import { newId } from "@/server/core/ids";
import {
  createSupabaseStore,
  databaseStore,
  decrypt,
  encrypt,
  readDocument,
  setDocumentStore,
  storeDocument,
} from "@/server/documents/storage";
import { validateUpload } from "@/server/documents/validate";

let organizationId = "";

beforeAll(async () => {
  organizationId = newId("org");
  const now = new Date().toISOString();
  await getDb().run(
    `INSERT INTO organizations (id, name, slug, plan, is_demo, created_at, updated_at)
     VALUES (?, 'Storage Test Ltd', ?, 'trial', 0, ?, ?)`,
    [organizationId, `storage-${organizationId}`, now, now],
  );
});

afterEach(() => setDocumentStore(undefined));

describe("SQL translation", () => {
  it("numbers placeholders and leaves quoted text alone", () => {
    expect(toPostgresPlaceholders("SELECT * FROM t WHERE a = ? AND b = '?' AND c = ?")).toBe(
      "SELECT * FROM t WHERE a = $1 AND b = '?' AND c = $2",
    );
    expect(toPostgresPlaceholders("SELECT 'it''s ?', ? FROM \"we?ird\"")).toBe(
      "SELECT 'it''s ?', $1 FROM \"we?ird\"",
    );
  });

  it("maps the two SQLite type names Postgres spells differently", () => {
    expect(toPostgresDdl("iv BLOB NOT NULL, weekly_hours REAL")).toBe(
      "iv BYTEA NOT NULL, weekly_hours DOUBLE PRECISION",
    );
  });
});

describe("transactions", () => {
  it("roll back every statement when the work fails", async () => {
    const slug = `rollback-${newId("org")}`;
    await expect(
      getDb().transaction(async () => {
        const now = new Date().toISOString();
        await getDb().run(
          `INSERT INTO organizations (id, name, slug, plan, is_demo, created_at, updated_at)
           VALUES (?, 'Rolled back', ?, 'trial', 0, ?, ?)`,
          [newId("org"), slug, now, now],
        );
        throw new Error("abort");
      }),
    ).rejects.toThrow("abort");
    const row = await getDb().get<{ count: number }>(
      "SELECT COUNT(*) AS count FROM organizations WHERE slug = ?",
      [slug],
    );
    expect(row?.count).toBe(0);
  });

  it("keep unrelated concurrent work out of an open transaction", async () => {
    const slug = `isolated-${newId("org")}`;
    let insideCount: number | undefined;

    const transaction = getDb()
      .transaction(async () => {
        const now = new Date().toISOString();
        await getDb().run(
          `INSERT INTO organizations (id, name, slug, plan, is_demo, created_at, updated_at)
           VALUES (?, 'Pending', ?, 'trial', 0, ?, ?)`,
          [newId("org"), slug, now, now],
        );
        // Yield so the concurrent reader below gets a chance to run.
        await new Promise((resolve) => setTimeout(resolve, 20));
        throw new Error("rollback");
      })
      .catch(() => undefined);

    // A read issued while the transaction is open must never see its
    // uncommitted row, on either engine.
    const reader = (async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      const row = await getDb().get<{ count: number }>(
        "SELECT COUNT(*) AS count FROM organizations WHERE slug = ?",
        [slug],
      );
      insideCount = row?.count;
    })();

    await Promise.all([transaction, reader]);
    expect(insideCount).toBe(0);
  });

  it("join an outer transaction instead of nesting", async () => {
    const result = await getDb().transaction(async () =>
      getDb().transaction(async () => {
        const row = await getDb().get<{ ok: number }>("SELECT 1 AS ok");
        return row?.ok;
      }),
    );
    expect(result).toBe(1);
  });
});

describe("Postgres lock-down", () => {
  it("enables row-level security on every table (Postgres only)", async () => {
    if (getDb().dialect !== "postgres") return;
    const tables = await getDb().all<{ tablename: string; rowsecurity: boolean }>(
      "SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = current_schema()",
    );
    expect(tables.length).toBeGreaterThan(20);
    expect(tables.filter((table) => !table.rowsecurity)).toEqual([]);
  });

  it("returns counts as numbers, not strings", async () => {
    const row = await getDb().get<{ count: number; total: number }>(
      "SELECT COUNT(*) AS count, SUM(1) AS total FROM organizations",
    );
    expect(typeof row?.count).toBe("number");
    expect(typeof row?.total).toBe("number");
  });

  it("round-trips binary data", async () => {
    const key = `test/${newId("doc")}`;
    await databaseStore.put(key, new Uint8Array([1, 2, 3, 250]));
    expect(Array.from((await databaseStore.get(key)) ?? [])).toEqual([1, 2, 3, 250]);
    await databaseStore.delete(key);
    expect(await databaseStore.get(key)).toBeUndefined();
  });
});

/* ------------------------------------------------- Supabase Storage --- */

interface FakeBucket {
  objects: Map<string, Uint8Array>;
  buckets: Map<string, { public: boolean }>;
  requests: Array<{ method: string; url: string; auth: string | null }>;
}

function fakeSupabase(state: FakeBucket): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    state.requests.push({ method, url: url.pathname, auth: headers.get("authorization") });
    if (headers.get("authorization") !== "Bearer service-role-key") {
      return new Response("unauthorised", { status: 401 });
    }

    const path = decodeURIComponent(url.pathname);
    const bucketMatch = /^\/storage\/v1\/bucket(?:\/(.+))?$/.exec(path);
    if (bucketMatch) {
      if (method === "GET") {
        const bucket = state.buckets.get(bucketMatch[1] ?? "");
        return bucket
          ? new Response(JSON.stringify({ id: bucketMatch[1], public: bucket.public }))
          : new Response(JSON.stringify({ error: "not found" }), { status: 400 });
      }
      const body = JSON.parse(String(init?.body)) as { id: string; public: boolean };
      state.buckets.set(body.id, { public: body.public });
      return new Response(JSON.stringify({ name: body.id }));
    }

    const read = /^\/storage\/v1\/object\/authenticated\/([^/]+)\/(.+)$/.exec(path);
    if (read && method === "GET") {
      const object = state.objects.get(`${read[1]}/${read[2]}`);
      return object
        ? new Response(new Uint8Array(object), { status: 200 })
        : new Response(JSON.stringify({ error: "not found" }), { status: 400 });
    }

    const write = /^\/storage\/v1\/object\/([^/]+)\/(.+)$/.exec(path);
    if (write && method === "POST") {
      const body = new Uint8Array(init?.body instanceof Uint8Array ? init.body : new Uint8Array(0));
      state.objects.set(`${write[1]}/${write[2]}`, body);
      return new Response(JSON.stringify({ Key: `${write[1]}/${write[2]}` }));
    }

    const remove = /^\/storage\/v1\/object\/([^/]+)$/.exec(path);
    if (remove && method === "DELETE") {
      const body = JSON.parse(String(init?.body)) as { prefixes: string[] };
      for (const prefix of body.prefixes) state.objects.delete(`${remove[1]}/${prefix}`);
      return new Response("[]");
    }
    return new Response("unexpected", { status: 500 });
  }) as typeof fetch;
}

function freshState(): FakeBucket {
  return { objects: new Map(), buckets: new Map(), requests: [] };
}

describe("Supabase Storage", () => {
  const options = (state: FakeBucket) => ({
    url: "https://project.supabase.co/",
    serviceRoleKey: "service-role-key",
    bucket: "contracts",
    fetch: fakeSupabase(state),
  });

  it("creates the bucket as private when it is missing", async () => {
    const state = freshState();
    await createSupabaseStore(options(state)).ensureBucket();
    expect(state.buckets.get("contracts")).toEqual({ public: false });
  });

  it("refuses to use a public bucket", async () => {
    const state = freshState();
    state.buckets.set("contracts", { public: true });
    await expect(createSupabaseStore(options(state)).ensureBucket()).rejects.toThrow(/public/);
  });

  it("uploads only ciphertext and reads the original back", async () => {
    const state = freshState();
    const store = createSupabaseStore(options(state));
    const plaintext = new TextEncoder().encode("EMPLOYMENT CONTRACT — salary GBP 58,000");

    await store.put("org_1/doc_1", plaintext);
    const stored = state.objects.get("contracts/org_1/doc_1");
    expect(stored).toBeDefined();
    expect(Buffer.from(stored ?? []).includes(Buffer.from("salary"))).toBe(false);
    expect(stored?.length).toBe(plaintext.length + 12 + 16);

    expect(new TextDecoder().decode(await store.get("org_1/doc_1"))).toBe(
      "EMPLOYMENT CONTRACT — salary GBP 58,000",
    );
    expect(state.requests.every((request) => request.auth === "Bearer service-role-key")).toBe(
      true,
    );
  });

  it("reports a missing object as missing and deletes objects", async () => {
    const state = freshState();
    const store = createSupabaseStore(options(state));
    expect(await store.get("org_1/nothing")).toBeUndefined();
    await store.put("org_1/doc_2", new Uint8Array([9, 9, 9]));
    await store.delete("org_1/doc_2");
    expect(state.objects.size).toBe(0);
  });

  it("fails loudly instead of losing a file when storage rejects the upload", async () => {
    const store = createSupabaseStore({
      url: "https://project.supabase.co",
      serviceRoleKey: "wrong-key",
      bucket: "contracts",
      fetch: fakeSupabase(freshState()),
    });
    await expect(store.put("org_1/doc_3", new Uint8Array([1]))).rejects.toThrow(/HTTP 401/);
  });

  it("stores and reads an uploaded contract end to end, scoped to its organisation", async () => {
    const state = freshState();
    setDocumentStore(createSupabaseStore(options(state)));
    const upload = validateUpload(
      "contract.txt",
      new TextEncoder().encode("EMPLOYMENT CONTRACT\nConfidential terms."),
    );

    const stored = await storeDocument(organizationId, null, upload);
    expect(state.objects.size).toBe(1);
    const document = await readDocument(organizationId, stored.id);
    expect(new TextDecoder().decode(document.bytes)).toContain("Confidential terms.");
    await expect(readDocument("org_someone_else", stored.id)).rejects.toThrow(/not found/i);
  });

  it("uses an authenticated IV per object, so tampering is detected", () => {
    const sealed = encrypt(new TextEncoder().encode("same text"));
    const again = encrypt(new TextEncoder().encode("same text"));
    expect(Buffer.from(sealed).equals(Buffer.from(again))).toBe(false);
    const tampered = new Uint8Array(sealed);
    tampered[14] = (tampered[14] ?? 0) ^ 0xff;
    expect(() => decrypt(tampered)).toThrow();
  });
});
