/**
 * Renders scenes to HTML, PDF and PNG and runs the code checks.
 *
 *   npm run render                      every fixture
 *   npm run render -- path/to/x.scene.json [more…]
 *
 * Writes to out/<restaurant>/<scene>.{html,pdf,png,report.json}.
 * Exits with 1 when any scene has an issue, so it can gate a build.
 */
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { exportScene, withBrowser } from "../export/export";
import { findSceneFiles, loadScene, sceneName } from "../fixtures/load";
import { getStyle } from "../styles";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2);
const files = args.length ? args.map((a) => resolve(a)) : await findSceneFiles(join(root, "fixtures"));

let failed = 0;
await withBrowser(async (browser) => {
  for (const file of files) {
    const { menu, scene } = await loadScene(file);
    const outDir = join(root, "out", basename(dirname(file)));
    const started = performance.now();
    const { report } = await exportScene(browser, { menu, scene, style: getStyle(scene.style.id) }, { outDir, basename: sceneName(file) });
    const ms = Math.round(performance.now() - started);
    const label = `${basename(dirname(file))}/${sceneName(file)}`;
    if (report.issues.length === 0) {
      console.log(`ok    ${label}  (${ms} ms)`);
    } else {
      failed++;
      console.log(`FAIL  ${label}  ${report.issues.length} issue(s)`);
      for (const issue of report.issues) {
        console.log(`        ${issue.kind}${issue.nodeId ? ` [${issue.nodeId}]` : ""}${issue.itemId ? ` (${issue.itemId})` : ""}: ${issue.detail}`);
      }
    }
  }
});

console.log(`\n${files.length - failed}/${files.length} scenes render with zero issues. Output: ${join(root, "out")}`);
process.exitCode = failed ? 1 : 0;
