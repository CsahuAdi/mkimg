import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { PATTERN_IDS } from "../assets/patterns";
import type { Brief } from "../brief/schema";
import { STYLE_IDS } from "../brief/schema";
import { FORMAT_IDS } from "../compose/formats";
import { exportScene, withBrowser } from "../export/export";
import { fitScene } from "../fit/fitter";
import { loadMenu } from "../fixtures/load";
import { kindOf } from "../kinds";
import { applySceneOps } from "../patch/apply";
import { planScene } from "../plan/planner";
import { backgroundOps, settleWash } from "../project/editor";
import { getStyle } from "../styles";

/**
 * Every fixture and format, planned by the rules, then given each pattern background: do the checks
 * still pass with the pattern behind the text? Usage: backgrounds [menu ids...] (--png writes one PNG per pattern)
 */
const root = join(import.meta.dirname, "..", "..");
const args = process.argv.slice(2);
const png = args.includes("--png");
const ids = args.filter((a) => !a.startsWith("--"));
const menus = ids.length ? ids : ["spice-route", "corner-kettle", "tandoor-lane", "glow-salon", "diwali-sale", "jazz-night", "new-hours", "exam-results", "festive-sales", "vaccine-camp", "annapurna"];
const outDir = join(root, "out", "backgrounds");
if (png) await mkdir(outDir, { recursive: true });

await withBrowser(async (browser) => {
  let total = 0;
  let clean = 0;
  const washes: Record<number, number> = {};
  for (const [i, menuId] of menus.entries()) {
    const menu = await loadMenu(join(root, "fixtures", menuId, "menu.json"));
    const cta = Object.values(menu.blocks).find((b) => b.type === "cta" && b.url);
    const menuUrl = kindOf(menu).layout === "poster" ? (cta && "url" in cta ? cta.url : undefined) : "https://menu.example/menu";
    for (const [j, format] of FORMAT_IDS.entries()) {
      // One style per fixture and format, turning through them, keeps the run short.
      const style = STYLE_IDS[(i + j) % STYLE_IDS.length]!;
      const brief: Brief = { menu, formats: [format], style, styleFromOwner: true, ...(menuUrl ? { menuUrl } : {}), tone: [], questions: [], assumptions: [] };
      const planned = (await planScene({ browser, brief, format })).scene;
      if (!planned) continue;
      for (const pattern of PATTERN_IDS) {
        total++;
        const asset = { src: `pattern:${pattern}`, licence: "generated" as const, focal: [0.5, 0.5] as [number, number], ops: [] };
        // As the editor does: the lightest fade that keeps every line readable.
        const wash = await settleWash(browser, { menu, scene: planned, style: getStyle(style) }, asset);
        washes[wash] = (washes[wash] ?? 0) + 1;
        const scene = applySceneOps(planned, backgroundOps(planned, asset, wash));
        const input = { menu, scene, style: getStyle(style) };
        const fit = await fitScene(browser, input, { fullCheck: true });
        const fitted = applySceneOps(scene, fit.ops);
        const issues = fit.issues;
        const name = `${menuId}/${format}.${style}+${pattern}`;
        if (issues.length === 0) clean++;
        else console.log(`issues     ${name}: ${issues.map((x) => `${x.kind} (${x.detail})`).join("; ")}`);
        if (png && j === 0) await exportScene(browser, { ...input, scene: fitted }, { outDir, basename: `${menuId}.${pattern}`, formats: ["png"] });
      }
    }
  }
  console.log(`\n${clean}/${total} clean with a pattern background. Fades used: ${Object.entries(washes).map(([w, n]) => `${Math.round(Number(w) * 100)}% ×${n}`).join(", ")}`);
});
