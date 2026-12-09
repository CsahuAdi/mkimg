import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { STYLE_IDS } from "../brief/schema";
import type { Brief } from "../brief/schema";
import { FORMAT_IDS } from "../compose/formats";
import { exportScene, withBrowser } from "../export/export";
import { loadMenu } from "../fixtures/load";
import { layoutIssues, planScene } from "../plan/planner";
import { kindOf } from "../kinds";
import { getStyle } from "../styles";

/**
 * The pipeline with no model: every fixture menu, format and style through the rule-based planner,
 * the fallback ladder and the fitter. The floor the model's plans must beat. Usage: rules [menu ids...]
 */
const root = join(import.meta.dirname, "..", "..");
const menus = process.argv.slice(2).length ? process.argv.slice(2) : ["spice-route", "corner-kettle", "tandoor-lane", "glow-salon", "diwali-sale", "jazz-night", "new-hours", "exam-results", "festive-sales", "vaccine-camp", "annapurna"];

await withBrowser(async (browser) => {
  let total = 0;
  let clean = 0;
  for (const menuId of menus) {
    const menu = await loadMenu(join(root, "fixtures", menuId, "menu.json"));
    for (const style of STYLE_IDS) {
      // Posters link to their call to action; lists to their page online.
      const cta = Object.values(menu.blocks).find((b) => b.type === "cta" && b.url);
      const menuUrl = kindOf(menu).layout === "poster" ? (cta && "url" in cta ? cta.url : undefined) : "https://menu.example/menu";
      const brief: Brief = { menu, formats: [...FORMAT_IDS], style, styleFromOwner: true, ...(menuUrl ? { menuUrl } : {}), tone: [], questions: [], assumptions: [] };
      for (const format of FORMAT_IDS) {
        total++;
        const result = await planScene({ browser, brief, format });
        const issues = layoutIssues(result.issues);
        if (result.scene && issues.length === 0) clean++;
        const outDir = join(root, "out", "rules", menuId);
        await mkdir(outDir, { recursive: true });
        let fill = "";
        if (result.scene) {
          const { report } = await exportScene(browser, { menu, scene: result.scene, style: getStyle(style) }, { outDir, basename: `${format}.${style}`, formats: ["png"] });
          if (report.fill !== undefined) fill = ` fill ${(report.fill * 100).toFixed(0)}%`;
        }
        const tag = result.scene ? (issues.length ? `ISSUES ${issues.map((i) => i.kind).join(",")}` : "clean") : "NO SCENE";
        console.log(`${tag.padEnd(10)} ${menuId}/${format}.${style}: ${result.plan?.composition ?? "-"}${result.scene && result.scene.pages > 1 ? ` on ${result.scene.pages} pages` : ""} after ${result.attempts.length} plan(s)${fill}`);
      }
    }
  }
  console.log(`\n${clean}/${total} clean with the rule-based planner alone.`);
});
