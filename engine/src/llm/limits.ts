import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** A model's free-tier limits: requests and tokens per minute, requests per day. */
export interface Limits {
  rpm: number;
  tpm: number;
  rpd: number;
}

/**
 * Free-tier limits for the text models with a quota on this project's key (ratelimits.md).
 * Models listed there at 0 / 0 (Gemini 3.1 Pro, Gemini 4 Neon, Carbon and Argon, Gemini 2 Flash,
 * every image-generation model) cannot be called and are left out.
 */
export const FREE_TIER: Record<string, Limits> = {
  "Gemini 4 Hydrogen": { rpm: 5, tpm: 250_000, rpd: 20 },
  "Gemini 3.8 Flash": { rpm: 5, tpm: 250_000, rpd: 20 },
  "Gemini 3.6 Flash": { rpm: 5, tpm: 250_000, rpd: 20 },
  "Gemini 3 Flash": { rpm: 5, tpm: 250_000, rpd: 20 },
  "Gemini 3.5 Flash Lite": { rpm: 15, tpm: 250_000, rpd: 500 },
  "Gemini 3.1 Flash Lite": { rpm: 15, tpm: 250_000, rpd: 500 },
  "Gemini 2.5 Flash Lite": { rpm: 10, tpm: 250_000, rpd: 20 },
  "Gemma 4 31B": { rpm: 30, tpm: 16_000, rpd: 14_400 },
  "Gemma 4 26B": { rpm: 30, tpm: 16_000, rpd: 14_400 },
};

/** Google resets daily quotas at midnight Pacific time. */
export function quotaDay(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

interface StoredUsage {
  day: string;
  requests: Record<string, number>;
  /** Models the server said are out of daily quota, whatever the local count says. */
  exhausted: string[];
}

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const realClock: Clock = { now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };

/**
 * Keeps calls inside the free tier. Per-minute limits are waited out; the daily count is kept in a
 * file, so it holds across runs, and a model at its daily limit is skipped until the quota resets.
 */
export class RateLimiter {
  private readonly recent = new Map<string, { at: number; tokens: number }[]>();
  private usage: StoredUsage;

  constructor(
    private readonly limits: Record<string, Limits>,
    private readonly file?: string,
    private readonly clock: Clock = realClock,
  ) {
    this.usage = this.load();
  }

  limitsFor(model: string): Limits | undefined {
    return this.limits[model];
  }

  /** Requests left today; Infinity for a model with no known limit. */
  remainingToday(model: string): number {
    this.roll();
    if (this.usage.exhausted.includes(model)) return 0;
    const limit = this.limits[model];
    return limit ? Math.max(0, limit.rpd - (this.usage.requests[model] ?? 0)) : Infinity;
  }

  usedToday(model: string): number {
    this.roll();
    return this.usage.requests[model] ?? 0;
  }

  /** Waits until a request of about `tokens` tokens fits this model's per-minute limits. */
  async acquire(model: string, tokens: number): Promise<void> {
    const limit = this.limits[model];
    if (!limit) return;
    for (;;) {
      const now = this.clock.now();
      const window = (this.recent.get(model) ?? []).filter((r) => now - r.at < 60_000);
      this.recent.set(model, window);
      const used = window.reduce((n, r) => n + r.tokens, 0);
      const fitsRequests = window.length < limit.rpm;
      const fitsTokens = window.length === 0 || used + tokens <= limit.tpm;
      if (fitsRequests && fitsTokens) {
        window.push({ at: now, tokens });
        return;
      }
      // Wait until the oldest request in the window is a minute old.
      await this.clock.sleep(Math.max(50, 60_000 - (now - window[0]!.at) + 25));
    }
  }

  /** Counts a request against today's quota, with its real token count once known. */
  record(model: string, tokens?: number): void {
    this.roll();
    this.usage.requests[model] = (this.usage.requests[model] ?? 0) + 1;
    if (tokens !== undefined) {
      const window = this.recent.get(model);
      const last = window?.at(-1);
      if (last) last.tokens = tokens;
    }
    this.save();
  }

  /** The server says this model is out of quota for today. */
  exhaust(model: string): void {
    this.roll();
    if (!this.usage.exhausted.includes(model)) this.usage.exhausted.push(model);
    this.save();
  }

  private roll(): void {
    const day = quotaDay(new Date(this.clock.now()));
    if (this.usage.day !== day) this.usage = { day, requests: {}, exhausted: [] };
  }

  private load(): StoredUsage {
    const day = quotaDay(new Date(this.clock.now()));
    if (this.file && existsSync(this.file)) {
      try {
        const stored = JSON.parse(readFileSync(this.file, "utf8")) as StoredUsage;
        if (stored.day === day) return { day, requests: stored.requests ?? {}, exhausted: stored.exhausted ?? [] };
      } catch {
        // A damaged file only loses today's count; the server still enforces the real limit.
      }
    }
    return { day, requests: {}, exhausted: [] };
  }

  private save(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(this.usage, null, 2));
  }
}
