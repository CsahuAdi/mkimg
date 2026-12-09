import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { STYLE_IDS, type StyleId } from "../brief/schema";
import { FORMAT_IDS, type FormatId } from "../compose/formats";
import { exportScene, withBrowser } from "../export/export";
import { loadEnv } from "../llm/env";
import { GeminiModel } from "../llm/gemini";
import { isCredentialsError, isQuotaExhausted, RecordingModel, ScriptedModel, SIGN_IN_HELP, type StructuredModel } from "../llm/model";
import { compose } from "../pipeline";
import { getStyle } from "../styles";

/**
 * The owner's text in, designed menus out: brief, one planned and fitted scene per format, PNG and PDF.
 * Usage: compose <input.txt> [--format a4-menu,...] [--style street-bold] [--rules] [--replay responses.json]
 *   --rules      plan layouts with the rule-based planner only (the brief still needs the model)
 *   --no-review  skip the quality loop (vision critique and fixer)
 *   --replay  use model outputs saved by an earlier run instead of calling the API
 */
const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const file = args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.match(/^--(format|style|replay)$/));
if (!file) {
  console.error("Usage: compose <input.txt> [--format a4-menu,...] [--style id] [--rules] [--replay responses.json]");
  process.exit(2);
}
const formats = flag("format")?.split(",") as FormatId[] | undefined;
for (const f of formats ?? []) if (!FORMAT_IDS.includes(f)) throw new Error(`Unknown format ${f}; one of ${FORMAT_IDS.join(", ")}`);
const style = flag("style") as StyleId | undefined;
if (style && !STYLE_IDS.includes(style)) throw new Error(`Unknown style ${style}; one of ${STYLE_IDS.join(", ")}`);

loadEnv();
const replay = flag("replay");
const model: StructuredModel = replay ? new ScriptedModel(JSON.parse(await readFile(replay, "utf8"))) : new RecordingModel(new GeminiModel());
const input = await readFile(file, "utf8");
const root = join(import.meta.dirname, "..", "..");

await withBrowser(async (browser) => {
  let result;
  try {
    result = await compose({ browser, input, model, planner: args.includes("--rules") ? null : model, reviewer: args.includes("--no-review") ? null : model, formats, style });
  } catch (err) {
    if (isCredentialsError(err)) {
      console.error(SIGN_IN_HELP);
      process.exit(1);
    }
    if (isQuotaExhausted(err)) {
      console.error((err as Error).message);
      process.exit(1);
    }
    throw err;
  }
  const outDir = join(root, "out", "compose", result.brief.brief?.menu.id ?? basename(file).replace(/\.\w+$/, ""));
  await mkdir(outDir, { recursive: true });
  if (model instanceof RecordingModel) await writeFile(join(outDir, "responses.json"), JSON.stringify(model.recorded, null, 2));
  await writeFile(join(outDir, "result.json"), JSON.stringify(result, null, 2));

  const brief = result.brief.brief;
  if (!brief) {
    console.log(`The brief failed its checks after ${result.brief.attempts.length} attempts:`);
    for (const e of result.brief.attempts.at(-1)?.errors ?? []) console.log(`  - ${e}`);
    process.exit(1);
  }
  console.log(`${brief.menu.title}: ${Object.keys(brief.menu.items).length} dishes in ${brief.menu.sectionOrder.length} sections`);
  for (const a of brief.assumptions) console.log(`  assumed: ${a}`);
  for (const q of brief.questions) console.log(`  question: ${q.question}`);
  if (result.status === "needs-answers") return;

  for (const scene of result.scenes) {
    const how = scene.usedFallback ? "rule-based fallback" : `model plan, attempt ${scene.attempts.length}`;
    if (!scene.scene) {
      console.log(`  ${scene.format}: no valid scene (${scene.attempts.length} attempts)`);
      continue;
    }
    await exportScene(browser, { menu: brief.menu, scene: scene.scene, style: getStyle(scene.style) }, { outDir, basename: scene.format, formats: ["png", "pdf"] });
    const issues = scene.issues.map((i) => `${i.kind}[${i.nodeId ?? "page"}]`).join(", ") || "no issues";
    console.log(`  ${scene.format}: ${scene.plan?.composition}, ${how}; ${issues}`);
    const review = scene.review;
    if (review) {
      const fixed = review.rounds.filter((r) => r.outcome === "improved").length;
      const status = review.final.critiqueError ? `critique failed: ${review.final.critiqueError}` : review.clean ? "clean" : "issues left";
      console.log(`    review: ${review.rounds.length} round(s), ${fixed} improved; ${status}`);
      for (const note of review.notes) console.log(`    note${note.nodeId ? ` [${note.nodeId}]` : ""}: ${note.text}`);
    }
  }
  console.log(`\nWrote ${outDir}`);
});
