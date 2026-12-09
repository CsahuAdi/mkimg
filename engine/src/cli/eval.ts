import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { withBrowser } from "../export/export";
import { loadEnv } from "../llm/env";
import { DEFAULT_CHAINS, GeminiModel } from "../llm/gemini";
import { FREE_TIER } from "../llm/limits";
import { isCredentialsError, isQuotaExhausted, RecordingModel, ScriptedModel, SIGN_IN_HELP, type StructuredModel, type Usage } from "../llm/model";
import { compose, type ComposeResult } from "../pipeline";
import { layoutIssues } from "../plan/planner";
import { blockStrings } from "../schema";

/**
 * The Phase 1 gate, and step B's per kind: runs every input in testset/inputs through brief, plan
 * and fit, and reports how many produce a valid scene on the first pass. Usage: eval [ids...] [--replay] [--resume] [--model name] [--gate 0.8]
 *   --replay  re-run from the model outputs saved by the last live run (out/eval/<id>/responses.json), at no cost
 *   --resume  skip inputs that already have a result: the free tier allows only so many requests a day
 *   --model   one Gemini model for every step (a display name from ratelimits.md or an id), so runs compare
 */
interface Expectation {
  /** What the input is: menu, price-list, offer, event or announcement. */
  kind?: string;
  /** Poster lines by type ("offer", "when", "cta"…): a line of that type must contain the text, case ignored. */
  lines?: Record<string, string>;
  /** The link the QR code should carry. */
  url?: string;
  dishes?: number;
  sections?: number;
  /** The input cannot be made into a menu without asking the owner. */
  mustAsk?: boolean;
  formats?: string[];
}

interface Row {
  id: string;
  /** The kind the brief found, or the expected one when there is no brief. */
  kind?: string;
  status: ComposeResult["status"] | "error";
  briefFirstPass: boolean;
  briefAttempts: number;
  /** The gate: the brief and every format's first plan were valid on the first try. */
  firstPassValid: boolean;
  firstPassClean: boolean;
  formats: {
    format: string;
    composition?: string;
    firstPassValid: boolean;
    firstPassClean: boolean;
    usedFallback: boolean;
    planAttempts: number;
    issues: string[];
    /** Phase 2: after the quality loop, no fixable check issue and no major critique point is left. */
    reviewClean?: boolean;
    reviewRounds?: number;
    notes?: string[];
  }[];
  expectationErrors: string[];
  usage: Usage;
  error?: string;
}

loadEnv();
const args = process.argv.slice(2);
const replay = args.includes("--replay");
const resume = args.includes("--resume");
const valueOf = (name: string) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);
const gate = Number(valueOf("gate") ?? 0.8);
const pinned = valueOf("model");
const ids = args.filter((a, i) => !a.startsWith("--") && !["--gate", "--model"].includes(args[i - 1] ?? ""));

const root = join(import.meta.dirname, "..", "..");
const inputsDir = join(root, "testset", "inputs");
const expectations: Record<string, Expectation> = JSON.parse(await readFile(join(root, "testset", "expectations.json"), "utf8"));
const files = (await readdir(inputsDir)).filter((f) => /\.(txt|csv|md)$/.test(f)).sort();
const selected = files.filter((f) => ids.length === 0 || ids.includes(f.replace(/\.\w+$/, "")));
const outRoot = join(root, "out", "eval");

const live = replay
  ? undefined
  : new GeminiModel(pinned ? { chains: Object.fromEntries(Object.keys(DEFAULT_CHAINS).map((t) => [t, [pinned]])) as typeof DEFAULT_CHAINS } : {});
let stoppedForQuota: string | undefined;
const rows: Row[] = [];

await withBrowser(async (browser) => {
  for (const file of selected) {
    const id = file.replace(/\.\w+$/, "");
    const outDir = join(outRoot, id);
    if (resume && !replay && existsSync(join(outDir, "result.json"))) {
      const saved = JSON.parse(await readFile(join(outDir, "row.json"), "utf8").catch(() => "null")) as Row | null;
      if (saved) {
        rows.push(saved);
        continue;
      }
    }
    await mkdir(outDir, { recursive: true });
    let model: StructuredModel;
    if (replay) {
      const saved = join(outDir, "responses.json");
      if (!existsSync(saved)) {
        console.log(`skip ${id}: no saved responses to replay`);
        continue;
      }
      model = new ScriptedModel(JSON.parse(await readFile(saved, "utf8")));
    } else {
      model = new RecordingModel(live!);
    }
    const input = await readFile(join(inputsDir, file), "utf8");
    const started = Date.now();
    let row: Row;
    try {
      const result = await compose({ browser, input, model });
      row = toRow(id, result, expectations[id] ?? {});
      await writeFile(join(outDir, "result.json"), JSON.stringify(result, null, 2));
    } catch (err) {
      if (isCredentialsError(err)) {
        console.error(SIGN_IN_HELP);
        process.exit(1);
      }
      if (isQuotaExhausted(err)) {
        stoppedForQuota = (err as Error).message;
        if (model instanceof RecordingModel) await writeFile(join(outDir, "responses.json"), JSON.stringify(model.recorded, null, 2));
        break;
      }
      row = { id, status: "error", briefFirstPass: false, briefAttempts: 0, firstPassValid: false, firstPassClean: false, formats: [], expectationErrors: [], usage: zero(), error: (err as Error).message };
    }
    if (model instanceof RecordingModel) await writeFile(join(outDir, "responses.json"), JSON.stringify(model.recorded, null, 2));
    await writeFile(join(outDir, "row.json"), JSON.stringify(row, null, 2));
    rows.push(row);
    const mark = row.firstPassValid ? (row.firstPassClean ? "clean" : "valid") : "FAIL ";
    const detail = row.error ?? row.formats.map((f) => `${f.format}:${f.composition ?? "-"}${f.usedFallback ? "(fallback)" : ""}${f.issues.length ? `[${f.issues.join(",")}]` : ""}`).join(" ");
    console.log(`${mark} ${id.padEnd(28)} ${((Date.now() - started) / 1000).toFixed(1)}s  ${detail}${row.expectationErrors.length ? `  expect: ${row.expectationErrors.join("; ")}` : ""}`);
  }
});

const n = rows.length;
const count = (p: (r: Row) => boolean) => rows.filter(p).length;
const pct = (k: number) => (n ? `${((100 * k) / n).toFixed(0)}%` : "-");
const valid = count((r) => r.firstPassValid);
const plans = rows.flatMap((r) => r.formats);
const usage = rows.reduce((u, r) => add(u, r.usage), zero());
const summary = [
  `Inputs: ${n}`,
  ...perKind(),
  `First pass valid (gate): ${valid}/${n} = ${pct(valid)} (needs ${(gate * 100).toFixed(0)}%)`,
  `First pass clean: ${count((r) => r.firstPassClean)}/${n} = ${pct(count((r) => r.firstPassClean))}`,
  `Brief valid on first try: ${count((r) => r.briefFirstPass)}/${n}`,
  `Scenes: ${plans.length}; first plan valid ${plans.filter((f) => f.firstPassValid).length}, fell back to rules ${plans.filter((f) => f.usedFallback).length}, shipped with layout issues ${plans.filter((f) => f.issues.length).length}`,
  `After review, zero issues (Phase 2 gate, needs 95%): ${plans.filter((f) => f.reviewClean).length}/${plans.filter((f) => f.reviewClean !== undefined).length} scenes; ${plans.reduce((n, f) => n + (f.reviewRounds ?? 0), 0)} fix rounds in all`,
  `Expectation mismatches: ${count((r) => r.expectationErrors.length > 0)}`,
  `Errors: ${count((r) => r.status === "error")}`,
  `Tokens: ${usage.inputTokens} in, ${usage.outputTokens} out, ${usage.cacheReadTokens} cache read, ${usage.cacheWriteTokens} cache write`,
];
if (live) {
  const today = Object.keys(FREE_TIER).map((m) => [m, live.limiter.usedToday(m)] as const).filter(([, n]) => n > 0);
  summary.push(`Requests today: ${today.map(([m, n]) => `${m} ${n}/${live.limiter.limitsFor(m)?.rpd}`).join(", ") || "none"}`);
}
console.log(`\n${summary.join("\n")}`);
if (stoppedForQuota) console.log(`\nStopped early: ${stoppedForQuota}. Run again with --resume after the reset to carry on.`);
if (n < 50) console.log(`\nThe gate is defined on 50 real menus; this run had ${n}. See testset/README.md.`);
await mkdir(outRoot, { recursive: true });
await writeFile(join(outRoot, "report.json"), JSON.stringify({ gate, summary, rows }, null, 2));
process.exitCode = n > 0 && valid / n >= gate ? 0 : 1;

/** Step B's gate is per kind: first-pass results for each kind the run covered, when there are several. */
function perKind(): string[] {
  const kinds = [...new Set(rows.map((r) => r.kind ?? "unknown"))].sort();
  if (kinds.length < 2) return [];
  return kinds.map((k) => {
    const of = rows.filter((r) => (r.kind ?? "unknown") === k);
    const v = of.filter((r) => r.firstPassValid).length;
    const c = of.filter((r) => r.firstPassClean).length;
    return `  ${k}: ${of.length} inputs, first pass valid ${v}/${of.length}, clean ${c}/${of.length}`;
  });
}

function toRow(id: string, result: ComposeResult, expect: Expectation): Row {
  const brief = result.brief.brief;
  // The first answer the model gave counts; a request that failed in transport (an overloaded
  // model, a timeout) was retried and says nothing about the brief.
  const answered = result.brief.attempts.filter((a) => a.draft);
  const briefFirstPass = Boolean(brief) && answered.length === 1 && answered[0]!.errors.length === 0;
  const formats = result.scenes.map((s) => ({
    format: s.format,
    composition: s.plan?.composition,
    firstPassValid: s.firstPassValid,
    firstPassClean: s.firstPassClean,
    usedFallback: s.usedFallback,
    planAttempts: s.attempts.length,
    issues: [...new Set(layoutIssues(s.issues).map((i) => i.kind))],
    ...(s.review ? { reviewClean: s.review.clean, reviewRounds: s.review.rounds.length, notes: s.review.notes.map((n) => n.text) } : {}),
  }));
  const asked = (brief?.questions.length ?? 0) > 0;
  const errors: string[] = [];
  if (brief) {
    const dishes = Object.keys(brief.menu.items).length;
    if (expect.dishes !== undefined && dishes !== expect.dishes) errors.push(`${dishes} dishes, expected ${expect.dishes}`);
    if (expect.sections !== undefined && brief.menu.sectionOrder.length !== expect.sections) errors.push(`${brief.menu.sectionOrder.length} sections, expected ${expect.sections}`);
    if (expect.mustAsk && !asked) errors.push("expected a question to the owner");
    if (expect.formats && [...expect.formats].sort().join() !== [...brief.formats].sort().join()) errors.push(`formats ${brief.formats.join(",")}, expected ${expect.formats.join(",")}`);
    if (expect.kind && brief.menu.kind !== expect.kind) errors.push(`kind ${brief.menu.kind}, expected ${expect.kind}`);
    const norm = (t: string) => t.trim().toLowerCase().replace(/\s+/g, " ");
    for (const [type, text] of Object.entries(expect.lines ?? {})) {
      const found = Object.values(brief.menu.blocks).filter((b) => (b.type === "text" ? b.role : b.type) === type);
      if (!found.some((b) => norm(blockStrings(b).join(" ")).includes(norm(text)))) {
        errors.push(`${type} line ${found.length ? found.map((b) => `"${blockStrings(b).join(" · ")}"`).join(", ") : "missing"}, expected "${text}"`);
      }
    }
    if (expect.url && brief.menuUrl !== expect.url) errors.push(`QR link ${brief.menuUrl ?? "none"}, expected ${expect.url}`);
  }
  // An input that must be asked about passes when the brief asks; it has no scene to plan.
  const needsAnswers = expect.mustAsk && asked;
  const scenesValid = formats.length > 0 && formats.every((f) => f.firstPassValid);
  return {
    id,
    kind: brief?.menu.kind ?? expect.kind,
    status: result.status,
    briefFirstPass,
    briefAttempts: result.brief.attempts.length,
    firstPassValid: briefFirstPass && errors.length === 0 && (needsAnswers || scenesValid),
    firstPassClean: briefFirstPass && errors.length === 0 && (needsAnswers || (scenesValid && formats.every((f) => f.firstPassClean))),
    formats,
    expectationErrors: errors,
    usage: [...result.brief.usage, ...result.scenes.flatMap((s) => [...s.usage, ...(s.review?.usage ?? [])])].reduce(add, zero()),
  };
}

function zero(): Usage {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
}
function add(a: Usage, b: Usage): Usage {
  return { inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens, cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens, cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens };
}
