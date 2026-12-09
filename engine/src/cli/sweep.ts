import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { defaultPlan } from "../compose/auto";
import { buildScene, checkPlan, compositionsFor } from "../compose/compositions";
import { FORMAT_IDS } from "../compose/formats";
import { exportScene, withBrowser } from "../export/export";
import { fitScene } from "../fit/fitter";
import { loadMenu } from "../fixtures/load";
import { applySceneOps } from "../patch/apply";
import { Scene } from "../schema";
import { getStyle, styles } from "../styles";

/**
 * Builds every composition the grammar allows, for each fixture menu, format and style, using the
 * rule-based plan, then fits and checks it. Shows where the composition library itself breaks,
 * with no model involved. Usage: sweep [menu ids...]
 */
const root = join(import.meta.dirname, "..", "..");
const menus = process.argv.slice(2).length ? process.argv.slice(2) : ["spice-route", "corner-kettle", "tandoor-lane"];
const qrUrl = "https://menu.example/menu";

await withBrowser(async (browser) => {
  let total = 0;
  let clean = 0;
  const failures: string[] = [];
  for (const menuId of menus) {
    const menu = await loadMenu(join(root, "fixtures", menuId, "menu.json"));
    for (const format of FORMAT_IDS) {
      for (const style of Object.keys(styles)) {
        for (const composition of compositionsFor(format, style)) {
          total++;
          const name = `${menuId}/${format}.${style}.${composition}`;
          const plan = defaultPlan(menu, format, style, { composition, qrUrl });
          const errors = checkPlan(menu, format, style, plan, qrUrl);
          if (errors.length) {
            failures.push(`${name}: plan rejected: ${errors.join("; ")}`);
            continue;
          }
          const parsed = Scene.safeParse(buildScene({ menu, format, style: getStyle(style), plan, qrUrl }));
          if (!parsed.success) {
            failures.push(`${name}: invalid scene: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
            continue;
          }
          const input = { menu, scene: parsed.data, style: getStyle(style) };
          const fit = await fitScene(browser, input);
          const scene = applySceneOps(parsed.data, fit.ops);
          const outDir = join(root, "out", "sweep", menuId);
          await mkdir(outDir, { recursive: true });
          const { report } = await exportScene(browser, { ...input, scene }, { outDir, basename: `${format}.${style}.${composition}`, formats: ["png"] });
          if (report.issues.length === 0) clean++;
          else failures.push(`${name}: ${report.issues.map((i) => `${i.kind}[${i.nodeId ?? "page"}]`).join(", ")}  (${fit.log.join("; ")})`);
        }
      }
    }
  }
  for (const f of failures) console.log(`FAIL ${f}`);
  console.log(`\n${clean}/${total} composed scenes have zero issues.`);
});
