import { join } from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { GoogleGenAI, ThinkingLevel, type GenerateContentResponse } from "@google/genai";
import { ENGINE_ROOT } from "./env";
import { geminiSchema } from "./json-schema";
import { FREE_TIER, RateLimiter, quotaDay, realClock, type Clock } from "./limits";
import {
  CredentialsError,
  ModelError,
  QuotaExhaustedError,
  type Effort,
  type GenerateRequest,
  type GenerateResult,
  type StructuredModel,
  type Task,
} from "./model";

/**
 * Which models each task tries, best first. When one is out of today's quota the next takes
 * over: the Flash models allow 20 requests a day on the free tier, the Flash Lite ones 500.
 * Override with GEMINI_MODEL (every task) or GEMINI_MODEL_READ, _BRIEF, _EDIT, _PLAN, _CRITIQUE, _FIX:
 * a display name from ratelimits.md or a model id, several separated by commas.
 */
export const DEFAULT_CHAINS: Record<Task, string[]> = {
  read: ["Gemini 3.8 Flash", "Gemini 4 Hydrogen", "Gemini 3.6 Flash", "Gemini 3 Flash", "Gemini 3.5 Flash Lite", "Gemini 3.1 Flash Lite"],
  brief: ["Gemini 3.8 Flash", "Gemini 4 Hydrogen", "Gemini 3.6 Flash", "Gemini 3 Flash", "Gemini 3.5 Flash Lite", "Gemini 3.1 Flash Lite"],
  edit: ["Gemini 3.8 Flash", "Gemini 4 Hydrogen", "Gemini 3.6 Flash", "Gemini 3 Flash", "Gemini 3.5 Flash Lite", "Gemini 3.1 Flash Lite"],
  plan: ["Gemini 3.8 Flash", "Gemini 4 Hydrogen", "Gemini 3.6 Flash", "Gemini 3 Flash", "Gemini 3.5 Flash Lite", "Gemini 3.1 Flash Lite"],
  critique: ["Gemini 3.8 Flash", "Gemini 4 Hydrogen", "Gemini 3.6 Flash", "Gemini 3 Flash", "Gemini 3.5 Flash Lite", "Gemini 3.1 Flash Lite"],
  fix: ["Gemini 3.8 Flash", "Gemini 4 Hydrogen", "Gemini 3.6 Flash", "Gemini 3 Flash", "Gemini 3.5 Flash Lite", "Gemini 3.1 Flash Lite"],
};

const EFFORT: Record<Effort, ThinkingLevel> = {
  low: ThinkingLevel.LOW,
  medium: ThinkingLevel.MEDIUM,
  high: ThinkingLevel.HIGH,
  xhigh: ThinkingLevel.HIGH,
  max: ThinkingLevel.HIGH,
};

const CACHE_DIR = join(ENGINE_ROOT, ".cache");

export function chainsFromEnv(env: NodeJS.ProcessEnv = process.env): Record<Task, string[]> {
  const list = (v?: string) => v?.split(",").map((s) => s.trim()).filter(Boolean);
  const all = list(env.GEMINI_MODEL);
  const chains = { ...DEFAULT_CHAINS };
  for (const task of Object.keys(chains) as Task[]) {
    chains[task] = list(env[`GEMINI_MODEL_${task.toUpperCase()}`]) ?? all ?? chains[task];
  }
  return chains;
}

/** "Gemini 3.5 Flash Lite" → "gemini-3.5-flash-lite", the id pattern the API uses. */
export function idFromName(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-|-$/g, "");
}

const REQUEST_TIMEOUT_MS = 90_000;
const OVERLOAD_BACKOFF_MS = 5 * 60_000;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Words that make a different model, not a packaging of the same one ("Flash" vs "Flash Lite"). */
const DIFFERENT_MODEL = new Set(["lite", "pro", "flash", "image", "preview", "embedding"]);

/**
 * The one listed model that is `name` plus packaging words: "Gemma 4 31B" → "Gemma 4 31B IT",
 * "Gemma 4 26B" → "Gemma 4 26B A4B IT". Undefined when none or several match.
 */
export function variantOf(name: string, listed: { id: string; displayName: string }[]): string | undefined {
  const words = (s: string) => s.toLowerCase().split(/[\s-]+/).filter(Boolean);
  const want = words(name);
  const hits = listed.filter((m) => {
    const have = words(m.displayName || m.id);
    if (have.length <= want.length || want.some((w, i) => have[i] !== w)) return false;
    return have.slice(want.length).every((w) => !DIFFERENT_MODEL.has(w));
  });
  return hits.length === 1 ? hits[0]!.id : undefined;
}

/**
 * Gemini with structured output (responseJsonSchema), within the free tier: per-minute limits are
 * waited out, daily ones move the request to the next model in the task's chain. The key comes from
 * GEMINI_API_KEY or GOOGLE_API_KEY.
 */
export class GeminiModel implements StructuredModel {
  readonly name = "gemini";
  readonly limiter: RateLimiter;
  private readonly chains: Record<Task, string[]>;
  private readonly client?: GoogleGenAI;
  private readonly clock: Clock;
  /** Where the model list and daily counts are kept; null keeps them in memory only. */
  private readonly cacheDir: string | null;
  private ids?: Map<string, string>;
  /** Models that rejected a thinking level: sent without one from then on. */
  private readonly noThinking = new Set<string>();
  /** Models the API does not serve to this key, found this run. */
  private readonly missing = new Set<string>();
  /** When each model last answered 503: for five minutes after, it is tried after the others. */
  private readonly overloaded = new Map<string, number>();
  /** Progress for the person running it: waits, failures and fallbacks. Silent unless given or GEMINI_LOG is set. */
  private readonly log: (message: string) => void;

  constructor(
    options: { apiKey?: string; client?: GoogleGenAI; chains?: Record<Task, string[]>; limiter?: RateLimiter; clock?: Clock; cacheDir?: string | null; log?: (message: string) => void } = {},
  ) {
    const apiKey = options.apiKey ?? process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY;
    // The SDK's own retries (5 attempts, 429 included) would retry a spent daily quota and stack
    // with the chain's waits below, so they are off; the timeout keeps one stuck call from stalling a run.
    this.client =
      options.client ?? (apiKey ? new GoogleGenAI({ apiKey, httpOptions: { timeout: REQUEST_TIMEOUT_MS, retryOptions: { attempts: 1 } } }) : undefined);
    this.log = options.log ?? (process.env.GEMINI_LOG ? (m) => console.error(`  gemini: ${m}`) : () => {});
    this.chains = options.chains ?? chainsFromEnv();
    this.clock = options.clock ?? realClock;
    this.cacheDir = options.cacheDir === undefined ? CACHE_DIR : options.cacheDir;
    this.limiter = options.limiter ?? new RateLimiter(FREE_TIER, this.cacheDir ? join(this.cacheDir, "gemini-usage.json") : undefined, this.clock);
  }

  async generate<T>(req: GenerateRequest<T>): Promise<GenerateResult<T>> {
    if (!this.client) throw new CredentialsError("No Gemini API key: set GEMINI_API_KEY");
    const ids = await this.modelIds();
    const chain = this.chains[req.task];
    const outOfQuota: string[] = [];
    const notServed: string[] = [];
    let lastError: Error | undefined;
    // Rough size for the per-minute token limit: 4 characters a token, about 1,100 per page image.
    const estimate = Math.ceil((req.system.length + req.user.length) / 4) + (req.images?.length ?? 0) * 1100 + 2000;

    const idOf = (name: string) => ids.get(norm(name)) ?? (/\s/.test(name) ? idFromName(name) : name);
    // Overloaded models go last, in chain order, so a busy model is not paid for twice per request.
    const busy = (name: string) => this.clock.now() - (this.overloaded.get(idOf(name)) ?? -Infinity) < OVERLOAD_BACKOFF_MS;
    const order = [...chain.filter((n) => !busy(n)), ...chain.filter(busy)];
    for (const name of order) {
      const id = idOf(name);
      if (this.missing.has(id)) {
        notServed.push(name);
        continue;
      }
      if (this.limiter.remainingToday(name) <= 0) {
        outOfQuota.push(name);
        continue;
      }
      for (let attempt = 0; attempt < 3; attempt++) {
        const waited = await timed(() => this.limiter.acquire(name, estimate), this.clock);
        if (waited > 1000) this.log(`waited ${(waited / 1000).toFixed(0)}s for ${name}'s per-minute limit`);
        let response: GenerateContentResponse;
        const started = this.clock.now();
        try {
          response = await this.client.models.generateContent({
            model: id,
            contents: [
              {
                role: "user",
                parts: [...(req.images ?? []).map((img) => ({ inlineData: { mimeType: img.mediaType, data: img.data } })), { text: req.user }],
              },
            ],
            config: {
              systemInstruction: req.system,
              responseMimeType: "application/json",
              responseJsonSchema: geminiSchema(req.schema),
              maxOutputTokens: 24_576,
              ...(this.noThinking.has(id) ? {} : { thinkingConfig: { thinkingLevel: EFFORT[req.effort ?? "medium"] } }),
            },
          });
        } catch (err) {
          const status = (err as { status?: number }).status;
          const message = (err as Error).message ?? "";
          this.log(`${req.task} on ${name} failed after ${((this.clock.now() - started) / 1000).toFixed(0)}s: ${status ?? "no status"} ${message.slice(0, 160)}`);
          if (status === 401 || status === 403 || (status === 400 && /api[ _]?key/i.test(message))) {
            throw new CredentialsError(`Gemini refused the API key: ${message}`);
          }
          if (status === 429) {
            if (/per[ _-]?day|PerDay|daily/i.test(message)) {
              this.limiter.exhaust(name);
              outOfQuota.push(name);
              break;
            }
            const wait = retryDelayMs(message) ?? 30_000;
            if (wait > 90_000) break;
            await this.clock.sleep(wait);
            continue;
          }
          this.limiter.record(name);
          lastError = err as Error;
          if (status === 404) {
            this.missing.add(id);
            notServed.push(name);
            break;
          }
          if (status === 400 && /thinking/i.test(message) && !this.noThinking.has(id)) {
            this.noThinking.add(id);
            continue;
          }
          // Overloaded ("high demand"): another model answers sooner than this one recovers.
          if (status === 503) {
            this.overloaded.set(id, this.clock.now());
            break;
          }
          if (status !== undefined && status >= 500) {
            await this.clock.sleep(2000 * 2 ** attempt);
            continue;
          }
          break; // Another 400 (a schema feature this model lacks, say): try the next model.
        }

        this.overloaded.delete(id);
        this.log(`${req.task} answered by ${name} in ${((this.clock.now() - started) / 1000).toFixed(1)}s`);
        const usage = response.usageMetadata;
        const tokens = (usage?.promptTokenCount ?? 0) + (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0);
        this.limiter.record(name, tokens);
        const candidate = response.candidates?.[0];
        const blocked = response.promptFeedback?.blockReason;
        const finish = candidate?.finishReason;
        if (blocked || (finish && ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION"].includes(finish))) {
          throw new ModelError(`${name} declined the ${req.task} request (${blocked ?? finish})`, "refusal");
        }
        if (finish === "MAX_TOKENS") throw new ModelError(`The ${req.task} response from ${name} hit the output limit`, "max_tokens");
        let parsed: unknown;
        try {
          parsed = JSON.parse(response.text ?? "");
        } catch {
          throw new ModelError(`The ${req.task} response from ${name} was not JSON`, "unparsed");
        }
        const checked = req.schema.safeParse(parsed);
        if (!checked.success) {
          throw new ModelError(`The ${req.task} response from ${name} did not match its schema: ${checked.error.issues.slice(0, 3).map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`, "unparsed");
        }
        return {
          output: checked.data,
          model: name,
          usage: {
            inputTokens: usage?.promptTokenCount ?? 0,
            outputTokens: (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0),
            cacheReadTokens: usage?.cachedContentTokenCount ?? 0,
            cacheWriteTokens: 0,
          },
        };
      }
    }
    if (outOfQuota.length && outOfQuota.length + notServed.length >= chain.length) {
      throw new QuotaExhaustedError(`Every model for the ${req.task} step is out of today's free-tier quota (${outOfQuota.join(", ")}); it resets at midnight Pacific time`, outOfQuota);
    }
    throw lastError ?? new ModelError(`No model in the ${req.task} chain could answer`, "unparsed");
  }

  /**
   * Display names (as in ratelimits.md) to API model ids, from the key's own model list. Cached
   * for the day; when the list cannot be read, names map to ids by pattern.
   */
  async modelIds(): Promise<Map<string, string>> {
    if (this.ids) return this.ids;
    const file = this.cacheDir ? join(this.cacheDir, "gemini-models.json") : undefined;
    const today = quotaDay(new Date(this.clock.now()));
    let listed: { id: string; displayName: string }[] | undefined;
    if (file && existsSync(file)) {
      const cached = JSON.parse(readFileSync(file, "utf8")) as { day: string; models: { id: string; displayName: string }[] };
      if (cached.day === today) listed = cached.models;
    }
    if (!listed && this.client) {
      try {
        listed = [];
        for await (const m of await this.client.models.list()) {
          if (m.name) listed.push({ id: m.name.replace(/^models\//, ""), displayName: m.displayName ?? "" });
        }
        if (file && this.cacheDir) {
          mkdirSync(this.cacheDir, { recursive: true });
          writeFileSync(file, JSON.stringify({ day: today, models: listed }, null, 2));
        }
      } catch (err) {
        const status = (err as { status?: number }).status;
        if (status === 401 || status === 403 || (status === 400 && /api[ _]?key/i.test((err as Error).message))) {
          throw new CredentialsError(`Gemini refused the API key: ${(err as Error).message}`);
        }
        listed = undefined;
      }
    }
    const ids = new Map<string, string>();
    for (const m of listed ?? []) {
      ids.set(norm(m.id), m.id);
      if (m.displayName) ids.set(norm(m.displayName), m.id);
    }
    // A display name with no listed match still maps to its id pattern, if that id is listed.
    for (const name of Object.keys(FREE_TIER)) {
      const guess = idFromName(name);
      if (!ids.has(norm(name)) && ids.has(norm(guess))) ids.set(norm(name), ids.get(norm(guess))!);
      if (!ids.has(norm(name))) {
        const id = variantOf(name, listed ?? []);
        if (id) ids.set(norm(name), id);
      }
    }
    this.ids = ids;
    // With a model list in hand, a model it does not have is skipped rather than asked (a 404).
    if (listed) for (const name of Object.keys(FREE_TIER)) if (!ids.has(norm(name))) this.missing.add(idFromName(name));
    return ids;
  }
}

/** The wait a 429 asks for: "retryDelay": "23s", or "Please retry in 23.4s". */
export function retryDelayMs(message: string): number | undefined {
  const m = message.match(/retryDelay"?\s*:\s*"(\d+(?:\.\d+)?)s"/) ?? message.match(/retry in (\d+(?:\.\d+)?)\s*s/i);
  return m ? Math.ceil(Number(m[1]) * 1000) + 500 : undefined;
}

async function timed(work: () => Promise<unknown>, clock: Clock): Promise<number> {
  const start = clock.now();
  await work();
  return clock.now() - start;
}
