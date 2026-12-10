import type { GoogleGenAI } from "@google/genai";
import { describe, expect, it } from "vitest";
import * as z from "zod";
import { BriefDraft } from "../src/brief/schema";
import { LayoutPlan } from "../src/compose/compositions";
import { GeminiModel, idFromName, retryDelayMs } from "../src/llm/gemini";
import { geminiSchema } from "../src/llm/json-schema";
import { FREE_TIER, quotaDay, RateLimiter, type Clock } from "../src/llm/limits";
import { CritiqueOutput } from "../src/quality/critique";
import { FixOutput } from "../src/quality/fixer";

/** A clock that only moves when something sleeps. */
function fakeClock(start = Date.parse("2026-12-08T18:00:00Z")): Clock & { slept: number[] } {
  let t = start;
  const slept: number[] = [];
  return { slept, now: () => t, sleep: async (ms) => void (slept.push(ms), (t += ms)) };
}

type Call = { model: string; config: Record<string, unknown>; contents: { parts: Record<string, unknown>[] }[] };

/** Answers generateContent from a script of results or errors, and lists two models. */
function fakeClient(script: (call: Call) => unknown) {
  const calls: Call[] = [];
  const client = {
    models: {
      generateContent: async (call: Call) => {
        calls.push(call);
        const r = script(call);
        if (r instanceof Error) throw r;
        return r;
      },
      list: async () =>
        (async function* () {
          yield { name: "models/gemini-3.8-flash", displayName: "Gemini 3.8 Flash" };
          yield { name: "models/gemini-3.5-flash-lite", displayName: "Gemini 3.5 Flash-Lite" };
        })(),
    },
  };
  return { client: client as unknown as GoogleGenAI, calls };
}

const ok = (value: unknown) => ({ text: JSON.stringify(value), candidates: [{ finishReason: "STOP" }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20 } });
const apiError = (status: number, message: string) => Object.assign(new Error(message), { status });
const Schema = z.object({ answer: z.string() });
const chains = { read: ["Gemini 3.8 Flash"], brief: ["Gemini 3.8 Flash", "Gemini 3.5 Flash Lite"], edit: ["Gemini 3.8 Flash"], plan: ["Gemini 3.8 Flash"], critique: ["Gemini 3.8 Flash"], fix: ["Gemini 3.8 Flash"] };

function model(script: (call: Call) => unknown) {
  const clock = fakeClock();
  const { client, calls } = fakeClient(script);
  const m = new GeminiModel({ client, chains, clock, cacheDir: null });
  return { m, calls, clock };
}

describe("geminiSchema", () => {
  it("keeps only the JSON Schema Gemini accepts, for every schema the engine sends", () => {
    const allowed = new Set(["$id", "$defs", "$ref", "$anchor", "type", "format", "title", "description", "enum", "items", "prefixItems", "minItems", "maxItems", "minimum", "maximum", "anyOf", "oneOf", "properties", "additionalProperties", "required", "propertyOrdering"]);
    const walk = (node: unknown, path: string): void => {
      if (Array.isArray(node)) return node.forEach((n, i) => walk(n, `${path}/${i}`));
      if (!node || typeof node !== "object") return;
      for (const [k, v] of Object.entries(node)) {
        if (path.endsWith("/properties") || path.endsWith("/$defs")) walk(v, `${path}/${k}`);
        else {
          expect(allowed, `${path}/${k}`).toContain(k);
          if (k !== "enum" && k !== "required" && k !== "propertyOrdering") walk(v, `${path}/${k}`);
        }
      }
    };
    for (const schema of [BriefDraft, LayoutPlan, CritiqueOutput, FixOutput]) walk(geminiSchema(schema), "");
  });

  it("turns literals into one-value enums and keeps property order", () => {
    const s = geminiSchema(z.object({ b: z.literal("move"), a: z.number().positive() })) as Record<string, any>;
    expect(s.properties.b).toEqual({ type: "string", enum: ["move"] });
    expect(s.properties.a).toEqual({ type: "number", minimum: 0 });
    expect(s.propertyOrdering).toEqual(["b", "a"]);
  });
});

describe("RateLimiter", () => {
  it("waits out the per-minute limit and counts the day", async () => {
    const clock = fakeClock();
    const limiter = new RateLimiter({ m: { rpm: 2, tpm: 1000, rpd: 3 } }, undefined, clock);
    await limiter.acquire("m", 10);
    await limiter.acquire("m", 10);
    expect(clock.slept).toEqual([]);
    await limiter.acquire("m", 10);
    expect(clock.slept.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(60_000);
    for (let i = 0; i < 3; i++) limiter.record("m");
    expect(limiter.remainingToday("m")).toBe(0);
  });

  it("waits when a request would pass the tokens-per-minute limit", async () => {
    const clock = fakeClock();
    const limiter = new RateLimiter({ m: { rpm: 30, tpm: 16_000, rpd: 100 } }, undefined, clock);
    await limiter.acquire("m", 12_000);
    await limiter.acquire("m", 12_000);
    expect(clock.slept.length).toBeGreaterThan(0);
  });

  it("starts a new day at midnight Pacific", async () => {
    const clock = fakeClock(Date.parse("2026-12-09T07:59:00Z"));
    const limiter = new RateLimiter({ m: { rpm: 5, tpm: 1000, rpd: 1 } }, undefined, clock);
    limiter.record("m");
    expect(limiter.remainingToday("m")).toBe(0);
    await clock.sleep(2 * 60_000);
    expect(quotaDay(new Date(clock.now()))).toBe("2026-12-09");
    expect(limiter.remainingToday("m")).toBe(1);
  });
});

describe("GeminiModel", () => {
  it("sends system, images and the JSON schema, and checks the answer", async () => {
    const { m, calls } = model(() => ok({ answer: "yes" }));
    const result = await m.generate({ task: "brief", system: "sys", user: "hello", schema: Schema, images: [{ mediaType: "image/png", data: "AAAA" }] });
    expect(result.output).toEqual({ answer: "yes" });
    expect(result.model).toBe("Gemini 3.8 Flash");
    expect(result.usage).toMatchObject({ inputTokens: 100, outputTokens: 20 });
    const call = calls[0]!;
    expect(call.model).toBe("gemini-3.8-flash");
    expect(call.config).toMatchObject({ systemInstruction: "sys", responseMimeType: "application/json", thinkingConfig: { thinkingLevel: "MEDIUM" } });
    expect(call.contents[0]!.parts).toEqual([{ inlineData: { mimeType: "image/png", data: "AAAA" } }, { text: "hello" }]);
  });

  it("matches display names to listed ids even when punctuation differs", async () => {
    const { m, calls } = model((call) => (call.model === "gemini-3.8-flash" ? apiError(429, "Quota exceeded for GenerateRequestsPerDayPerProjectPerModel") : ok({ answer: "lite" })));
    const result = await m.generate({ task: "brief", system: "s", user: "u", schema: Schema });
    expect(result.model).toBe("Gemini 3.5 Flash Lite");
    expect(calls.map((c) => c.model)).toEqual(["gemini-3.8-flash", "gemini-3.5-flash-lite"]);
    // The exhausted model is skipped for the rest of the day.
    await m.generate({ task: "brief", system: "s", user: "u", schema: Schema });
    expect(calls.at(-1)!.model).toBe("gemini-3.5-flash-lite");
    expect(m.limiter.remainingToday("Gemini 3.8 Flash")).toBe(0);
  });

  it("moves on at once from an overloaded model and tries it last next time", async () => {
    let busy = true;
    const { m, calls, clock } = model((call) => (call.model === "gemini-3.8-flash" && busy ? apiError(503, "This model is currently experiencing high demand.") : ok({ answer: call.model })));
    const first = await m.generate({ task: "brief", system: "s", user: "u", schema: Schema });
    expect(first.model).toBe("Gemini 3.5 Flash Lite");
    expect(clock.slept).toEqual([]);
    busy = false;
    await m.generate({ task: "brief", system: "s", user: "u", schema: Schema });
    expect(calls.map((c) => c.model)).toEqual(["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-3.5-flash-lite"]);
    // Five minutes on, it is first again.
    await clock.sleep(5 * 60_000);
    await m.generate({ task: "brief", system: "s", user: "u", schema: Schema });
    expect(calls.at(-1)!.model).toBe("gemini-3.8-flash");
  });

  it("waits out a per-minute 429 and retries the same model", async () => {
    let n = 0;
    const { m, clock, calls } = model(() => (n++ === 0 ? apiError(429, 'Rate limited. {"retryDelay": "12s"}') : ok({ answer: "later" })));
    expect((await m.generate({ task: "plan", system: "s", user: "u", schema: Schema })).output.answer).toBe("later");
    expect(calls).toHaveLength(2);
    expect(clock.slept).toContain(12_500);
  });

  it("says so when every model is out of quota for the day", async () => {
    const { m } = model(() => apiError(429, "Quota exceeded per day"));
    await expect(m.generate({ task: "brief", system: "s", user: "u", schema: Schema })).rejects.toMatchObject({ name: "QuotaExhaustedError" });
  });

  it("stops at once on a bad key", async () => {
    const { m, calls } = model(() => apiError(400, "API key not valid. Please pass a valid API key."));
    await expect(m.generate({ task: "plan", system: "s", user: "u", schema: Schema })).rejects.toMatchObject({ name: "CredentialsError" });
    expect(calls).toHaveLength(1);
  });

  it("drops the thinking level for a model that rejects it", async () => {
    const { m, calls } = model((call) => ("thinkingConfig" in call.config ? apiError(400, "Thinking level is not supported for this model.") : ok({ answer: "plain" })));
    expect((await m.generate({ task: "plan", system: "s", user: "u", schema: Schema })).output.answer).toBe("plain");
    expect(calls.map((c) => "thinkingConfig" in c.config)).toEqual([true, false]);
  });

  it("reports an answer that does not match the schema, so the caller can retry", async () => {
    const { m } = model(() => ok({ wrong: 1 }));
    await expect(m.generate({ task: "plan", system: "s", user: "u", schema: Schema })).rejects.toMatchObject({ name: "ModelError", reason: "unparsed" });
  });

  it("fails clearly without a key", async () => {
    const m = new GeminiModel({ apiKey: "", chains, cacheDir: null });
    await expect(m.generate({ task: "brief", system: "s", user: "u", schema: Schema })).rejects.toMatchObject({ name: "CredentialsError" });
  });
});

describe("helpers", () => {
  it("reads retry delays and model id patterns", () => {
    expect(retryDelayMs('{"retryDelay": "23s"}')).toBe(23_500);
    expect(retryDelayMs("Please retry in 4.2s.")).toBe(4_700);
    expect(idFromName("Gemini 3.5 Flash Lite")).toBe("gemini-3.5-flash-lite");
    expect(Object.keys(FREE_TIER)).not.toContain("Gemini 3.1 Pro");
  });
});

describe("variantOf", () => {
  const listed = [
    { id: "gemma-4-31b-it", displayName: "Gemma 4 31B IT" },
    { id: "gemma-4-26b-a4b-it", displayName: "Gemma 4 26B A4B IT" },
    { id: "gemini-3.5-flash-lite", displayName: "Gemini 3.5 Flash Lite" },
  ];
  it("matches packaging suffixes but not different models", async () => {
    const { variantOf } = await import("../src/llm/gemini.js");
    expect(variantOf("Gemma 4 31B", listed)).toBe("gemma-4-31b-it");
    expect(variantOf("Gemma 4 26B", listed)).toBe("gemma-4-26b-a4b-it");
    expect(variantOf("Gemini 3.5 Flash", listed)).toBeUndefined();
    expect(variantOf("Gemini 3 Flash", listed)).toBeUndefined();
  });
});
