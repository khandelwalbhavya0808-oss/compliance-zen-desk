/**
 * Fixed-window rate limiting for the endpoints that are worth protecting:
 * sign-in attempts, magic-link requests, uploads and AI analysis runs.
 *
 * The counter lives in process memory, which is the right trade-off for a
 * single-node deployment. `RateLimitStore` is the seam to swap in Redis or
 * Durable Objects when the app runs on more than one instance.
 */
import { AppError } from "./errors";

export interface RateLimitStore {
  hit(key: string, windowMs: number): { count: number; resetAt: number };
}

class MemoryRateLimitStore implements RateLimitStore {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();

  hit(key: string, windowMs: number) {
    const now = Date.now();
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      const fresh = { count: 1, resetAt: now + windowMs };
      this.buckets.set(key, fresh);
      if (this.buckets.size > 5000) this.evict(now);
      return fresh;
    }
    existing.count += 1;
    return existing;
  }

  private evict(now: number) {
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
  }
}

const store: RateLimitStore = new MemoryRateLimitStore();

export interface RateLimitRule {
  name: string;
  limit: number;
  windowMs: number;
}

export const RATE_LIMITS = {
  signIn: { name: "sign-in", limit: 8, windowMs: 5 * 60_000 },
  magicLink: { name: "magic-link", limit: 5, windowMs: 15 * 60_000 },
  signUp: { name: "sign-up", limit: 5, windowMs: 60 * 60_000 },
  upload: { name: "upload", limit: 30, windowMs: 60_000 },
  aiAnalysis: { name: "ai-analysis", limit: 20, windowMs: 60_000 },
  monitoringRun: { name: "monitoring-run", limit: 10, windowMs: 60_000 },
  /** Calls to the scheduler endpoint per client, counted before the secret is checked. */
  monitorTriggerAttempt: { name: "monitor-trigger", limit: 10, windowMs: 60_000 },
  /** Authenticated scheduled passes, across all clients: enough for a 5-minute cron. */
  scheduledMonitoring: { name: "scheduled-monitoring", limit: 12, windowMs: 60 * 60_000 },
  demoRequest: { name: "demo-request", limit: 5, windowMs: 60 * 60_000 },
  mutation: { name: "mutation", limit: 240, windowMs: 60_000 },
} as const satisfies Record<string, RateLimitRule>;

export function enforceRateLimit(rule: RateLimitRule, subject: string): void {
  const { count, resetAt } = store.hit(`${rule.name}:${subject}`, rule.windowMs);
  if (count > rule.limit) {
    const retryAfter = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));
    throw new AppError("rate_limited", `Too many attempts. Try again in ${retryAfter} seconds.`, {
      details: { retryAfterSeconds: retryAfter },
    });
  }
}
