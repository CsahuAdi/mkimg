import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { exportScene, withBrowser } from "../export/export";
import { fitScene } from "../fit/fitter";
import { findSceneFiles, loadScene, sceneName } from "../fixtures/load";
import { applySceneOps } from "../patch/apply";
import { getStyle } from "../styles";

/**
 * Fits every fixture (or the scene files given) and exports the result to out/fitted/.
 * --reset starts each scene from typeScale 1 with no fitter settings, to test the fitter alone.
 */
const args = process.argv.slice(2);
const reset = args.includes("--reset");
const root = join(import.meta.dirname, "..", "..");
const files = args.filter((a) => !a.startsWith("--"));
const sceneFiles = files.length ? files : await findSceneFiles(join(root, "fixtures"));

await withBrowser(async (browser) => {
  let clean = 0;
  for (const file of sceneFiles) {
    const { menu, scene: original } = await loadScene(file);
    const scene = reset ? resetFit(original) : original;
    const style = getStyle(scene.style.id);
    const started = Date.now();
    const fit = await fitScene(browser, { menu, scene, style });
    const fitted = applySceneOps(scene, fit.ops);
    const restaurant = file.split("/").at(-2)!;
    const outDir = join(root, "out", "fitted", restaurant);
    await mkdir(outDir, { recursive: true });
    const { report } = await exportScene(browser, { menu, scene: fitted, style }, { outDir, basename: sceneName(file), formats: ["png"] });
    await writeFile(join(outDir, `${sceneName(file)}.scene.json`), JSON.stringify(fitted, null, 2));
    const ok = report.issues.length === 0;
    if (ok) clean++;
    const was = original.canvas.typeScale;
    console.log(`${ok ? "ok  " : "FAIL"}  ${restaurant}/${sceneName(file)}  scale ${fit.typeScale} (hand-tuned ${was})  ${Date.now() - started} ms`);
    for (const line of fit.log.slice(1)) console.log(`        ${line}`);
    for (const issue of report.issues) console.log(`        ! ${issue.kind} [${issue.nodeId ?? "page"}]: ${issue.detail}`);
  }
  console.log(`\n${clean}/${sceneFiles.length} fitted scenes have zero issues.`);
});

function resetFit<T extends { canvas: { typeScale: number; unit: string }; nodes: Record<string, { textScale?: number; leading?: number }> }>(scene: T): T {
  const copy = structuredClone(scene);
  // A neutral start: the style's own sizes on paper, about 2.4× that on a 1080 px social canvas.
  copy.canvas.typeScale = copy.canvas.unit === "px" ? 2.4 : 1;
  for (const node of Object.values(copy.nodes)) {
    delete node.textScale;
    delete node.leading;
  }
  return copy;
}
