/**
 * The model path end to end against a stubbed Messages API: what is sent, what
 * is stored, and what happens — and what is logged — when the call fails.
 *
 * No network: the key is fake and `fetch` is replaced for the whole file. The
 * demo organisation is seeded through the same service, so its drafts start out
 * as rule-pack fallbacks from the default 401 handler.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const FAKE_KEY = "sk-ant-test-0000-not-a-real-key-0000";
const MODEL = "claude-sonnet-5";

type Handler = () => Response;

function apiError(status: number, type: string, message: string): Response {
  return new Response(
    JSON.stringify({ type: "error", error: { type, message }, request_id: "req_test_401" }),
    { status, headers: { "content-type": "application/json" } },
  );
}

function modelReply(output: Record<string, unknown>, stopReason = "end_turn"): Response {
  return new Response(
    JSON.stringify({
      id: "msg_test",
      type: "message",
      role: "assistant",
      model: MODEL,
      // Current models think by default; an empty thinking block comes first.
      content: [
        { type: "thinking", thinking: "", signature: "sig" },
        { type: "text", text: JSON.stringify(output) },
      ],
      stop_reason: stopReason,
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

/** A well-formed answer that cites nothing, so it passes the evidence gate. */
function goodAnswer(overrides: Record<string, unknown> = {}) {
  return {
    summary: "The clause gives less notice than the supplied source requires.",
    affected_clause: "Termination",
    compliance_issue: "The notice period in the clause is shorter than the statutory minimum.",
    explanation: "The supplied requirement sets a minimum notice period that the clause undercuts.",
    recommended_change: "Raise the notice period to at least the statutory minimum.",
    proposed_clause:
      "Either party may end the employment by giving written notice of not less than the minimum period that applies under the governing law.",
    assumptions: ["The employee has completed the qualifying period."],
    confidence: 0.72,
    review_required: false, // the gate must override this
    finding_assessment: "confirmed_discrepancy",
    ...overrides,
  };
}

let handler: Handler = () => apiError(401, "authentication_error", "invalid x-api-key");
const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => handler());

let service: typeof import("@/server/ai/service");
let getDb: (typeof import("@/server/db/driver"))["getDb"];
let organizationId = "";
let issueId = "";
const actor = { userId: null, label: "Test", role: "HR" };

let errorSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;
let infoSpy: ReturnType<typeof vi.spyOn>;

function loggedLines(): string {
  return JSON.stringify([...errorSpy.mock.calls, ...warnSpy.mock.calls, ...infoSpy.mock.calls]);
}

function logged(scope: string): Record<string, unknown> | undefined {
  const call = errorSpy.mock.calls.find(
    (args) => typeof args[0] === "string" && args[0].includes(` ${scope}`),
  );
  return call?.[1] as Record<string, unknown> | undefined;
}

async function storedDraft(draftId: string) {
  const row = await getDb().get<{
    provider: string;
    model: string;
    latency_ms: number;
    review_required: number;
    original_text: string;
  }>(
    "SELECT provider, model, latency_ms, review_required, original_text FROM ai_drafts WHERE id = ?",
    [draftId],
  );
  if (!row) throw new Error(`draft ${draftId} not stored`);
  return row;
}

beforeAll(async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", FAKE_KEY);
  vi.stubGlobal("fetch", fetchMock);
  vi.resetModules();
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});

  service = await import("@/server/ai/service");
  ({ getDb } = await import("@/server/db/driver"));
  const { seedDemoOrganization, DEMO_ORGANIZATION_SLUG } = await import("@/server/seed/demo");
  await seedDemoOrganization();

  organizationId =
    (
      await getDb().get<{ id: string }>("SELECT id FROM organizations WHERE slug = ?", [
        DEMO_ORGANIZATION_SLUG,
      ])
    )?.id ?? "";
  // An issue the seed already drafted has passed every precondition gate.
  issueId =
    (
      await getDb().get<{ id: string }>(
        `SELECT i.id FROM compliance_issues i
         JOIN ai_drafts d ON d.compliance_issue_id = i.id AND d.superseded_at IS NULL
         WHERE i.organization_id = ? AND i.status NOT IN ('approved', 'rejected', 'dismissed')
         ORDER BY i.id LIMIT 1`,
        [organizationId],
      )
    )?.id ?? "";
  if (!issueId) throw new Error("the demo has no analysable issue");
});

afterEach(() => {
  errorSpy.mockClear();
  warnSpy.mockClear();
  infoSpy.mockClear();
  fetchMock.mockClear();
});

describe("model path with a key configured", () => {
  it("reports the model as the primary engine", () => {
    expect(service.describeEngine()).toMatchObject({
      primary: "anthropic",
      model: MODEL,
      modelConfigured: true,
    });
  });

  it("sends a request current models accept: no prefill, no temperature", async () => {
    handler = () => modelReply(goodAnswer());
    await service.generateDraftForIssue(organizationId, issueId, actor);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe("https://api.anthropic.com/v1/messages");
    const headers = init?.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe(FAKE_KEY);
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(body.model).toBe(MODEL);
    expect(body).not.toHaveProperty("temperature");
    const messages = body.messages as Array<{ role: string }>;
    expect(messages.map((m) => m.role)).toEqual(["user"]);
  });

  it("stores a model draft with provider, model and latency, always requiring review", async () => {
    handler = () => modelReply(goodAnswer());
    const result = await service.generateDraftForIssue(organizationId, issueId, actor);

    expect(result).toMatchObject({
      provider: "anthropic",
      model: MODEL,
      fellBackToRulePack: false,
    });
    const draft = await storedDraft(result.draftId);
    expect(draft.provider).toBe("anthropic");
    expect(draft.model).toBe(MODEL);
    expect(draft.latency_ms).toBeGreaterThanOrEqual(0);
    expect(draft.review_required).toBe(1);
    expect(errorSpy).not.toHaveBeenCalled();
  });
});

describe("model failures fall back to the rule pack, visibly", () => {
  it("on a 401, drafts from the rule pack and logs an error naming the status", async () => {
    handler = () => apiError(401, "authentication_error", "invalid x-api-key");
    const result = await service.generateDraftForIssue(organizationId, issueId, actor);

    expect(result.provider).toBe("rule-pack");
    expect(result.fellBackToRulePack).toBe(true);
    expect((await storedDraft(result.draftId)).provider).toBe("rule-pack");

    expect(logged("ai.anthropic.http_error")).toMatchObject({
      status: 401,
      errorType: "authentication_error",
      requestId: "req_test_401",
      model: MODEL,
    });
    expect(logged("ai.provider_failed")).toMatchObject({
      provider: "anthropic",
      code: "ai_unavailable",
      fallingBackTo: "rule-pack",
    });
  });

  it("never logs the key or the contract clause", async () => {
    handler = () => apiError(401, "authentication_error", "invalid x-api-key");
    const result = await service.generateDraftForIssue(organizationId, issueId, actor);
    const clause = (await storedDraft(result.draftId)).original_text;

    const lines = loggedLines();
    expect(lines).not.toContain(FAKE_KEY);
    expect(lines).not.toContain(clause.slice(0, 40));
  });

  it("rejects an answer that cites law outside the supplied source", async () => {
    handler = () =>
      modelReply(
        goodAnswer({
          proposed_clause:
            "Either party may end the employment by giving the notice required by section 999 of the Imaginary Employment Act 2031.",
        }),
      );
    const result = await service.generateDraftForIssue(organizationId, issueId, actor);

    expect(result.provider).toBe("rule-pack");
    expect(logged("ai.provider_failed")).toMatchObject({ code: "ai_invalid_output" });
  });

  it("treats a reply cut off at max_tokens as unusable", async () => {
    handler = () => modelReply(goodAnswer(), "max_tokens");
    const result = await service.generateDraftForIssue(organizationId, issueId, actor);

    expect(result.provider).toBe("rule-pack");
    expect(logged("ai.anthropic.unusable_stop")).toMatchObject({ stopReason: "max_tokens" });
  });

  it("logs a timeout or network failure without its detail", async () => {
    handler = () => {
      throw Object.assign(new Error("The operation was aborted due to timeout"), {
        name: "TimeoutError",
      });
    };
    const result = await service.generateDraftForIssue(organizationId, issueId, actor);

    expect(result.provider).toBe("rule-pack");
    expect(logged("ai.anthropic.request_failed")).toMatchObject({ reason: "timeout" });
  });
});

describe("analysis rate limit", () => {
  it("bounds model calls per organisation: the 21st run in a minute never reaches the API", async () => {
    const { enforceRateLimit, RATE_LIMITS } = await import("@/server/core/rate-limit");
    handler = () => modelReply(goodAnswer());

    // The same order as analyzeIssueFn: the limit is checked first, for every
    // run regardless of which provider would answer it.
    let limited = 0;
    for (let attempt = 0; attempt < 25; attempt += 1) {
      try {
        enforceRateLimit(RATE_LIMITS.aiAnalysis, organizationId);
      } catch (error) {
        expect((error as { code?: string }).code).toBe("rate_limited");
        limited += 1;
        continue;
      }
      await service.generateDraftForIssue(organizationId, issueId, actor);
    }

    expect(RATE_LIMITS.aiAnalysis.limit).toBe(20);
    expect(fetchMock).toHaveBeenCalledTimes(20);
    expect(limited).toBe(5);
  });
});
