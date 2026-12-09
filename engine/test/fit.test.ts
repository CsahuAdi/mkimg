import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exportScene, launchBrowser } from "../src/export/export";
import { fitScene } from "../src/fit/fitter";
import { applySceneOps } from "../src/patch/apply";
import type { MenuDocument, Scene } from "../src/schema";
import { getStyle } from "../src/styles";
import { allFixtures, clone, fixture } from "./helpers";

let browser: Browser;
beforeAll(async () => {
  browser = await launchBrowser();
}, 60_000);
afterAll(async () => {
  await browser?.close();
});

async function fitAndCheck(menu: MenuDocument, scene: Scene) {
  const style = getStyle(scene.style.id);
  const fit = await fitScene(browser, { menu, scene, style });
  const fitted = applySceneOps(scene, fit.ops);
  const { report } = await exportScene(browser, { menu, scene: fitted, style }, { outDir: "/tmp", basename: "unused", formats: [] });
  return { fit, fitted, issues: report.issues };
}

function neutral(scene: Scene): Scene {
  const copy = clone(scene);
  copy.canvas.typeScale = copy.canvas.unit === "px" ? 2.4 : 1;
  delete copy.canvas.spacing;
  for (const node of Object.values(copy.nodes)) {
    delete node.textScale;
    delete node.leading;
  }
  return copy;
}

describe("fitScene", () => {
  it("fits every fixture from a neutral start, with zero issues", { timeout: 120_000 }, async () => {
    for (const { menu, scene } of await allFixtures()) {
      const { issues, fit } = await fitAndCheck(menu, neutral(scene));
      expect(issues, `${scene.id}: ${fit.log.join("; ")}`).toEqual([]);
    }
  });

  it("grows type to fill a roomy page, and keeps print text at 8 pt or more", { timeout: 60_000 }, async () => {
    const { menu, scene } = await fixture("spice-route", "a4-editorial-warm");
    const { fit } = await fitAndCheck(menu, neutral(scene));
    expect(fit.typeScale).toBeGreaterThan(1.2);
    const { fit: dense } = await fitAndCheck((await fixture("tandoor-lane", "a4-editorial-warm")).menu, neutral((await fixture("tandoor-lane", "a4-editorial-warm")).scene));
    // Forty dishes leave little room to grow, and the print minimum stops any shrinking below the style's sizes.
    expect(dense.typeScale).toBeGreaterThanOrEqual(1);
    expect(dense.typeScale).toBeLessThan(fit.typeScale);
  });

  it("reflows a list into more columns before giving up", { timeout: 60_000 }, async () => {
    const { menu, scene } = await fixture("tandoor-lane", "instagram-post");
    const cramped = neutral(scene);
    const list = cramped.nodes.biryani!;
    if (list.type !== "item-list") throw new Error("fixture changed: biryani should be an item list");
    list.bind = "menu:/sections/breads";
    list.slot = { col: [1, 12], row: [9, 12] };
    const { fit, issues } = await fitAndCheck(menu, cramped);
    expect(fit.log).toContain("biryani: reflowed into 2 columns");
    expect(fit.ops).toContainEqual({ op: "replace", path: "/nodes/biryani/columns", value: 2 });
    expect(issues).toEqual([]);
  });

  it("flags what cannot fit instead of dropping dishes", { timeout: 60_000 }, async () => {
    const { menu, scene } = await fixture("spice-route", "table-tent");
    const cramped = neutral(scene);
    cramped.nodes.mains!.slot = { col: [1, 6], row: [6, 6] };
    const { fit, issues, fitted } = await fitAndCheck(menu, cramped);
    expect(issues).toContainEqual(expect.objectContaining({ kind: "overflow", nodeId: "mains" }));
    expect(fit.log.join("\n")).toMatch(/mains: still does not fit; flagged/);
    expect(fitted.nodes.mains).toBeDefined();
  });

  it("leaves text the user sized alone", { timeout: 60_000 }, async () => {
    const { menu, scene } = await fixture("spice-route", "a4-editorial-warm");
    const owned = neutral(scene);
    owned.nodes.notes!.textScale = 0.9;
    owned.nodes.notes!.userSet = ["fontSize"];
    const { fit } = await fitAndCheck(menu, owned);
    expect(fit.ops.some((op) => op.path.startsWith("/nodes/notes/"))).toBe(false);
  });

  it("opens up spacing so a short menu fills its columns", { timeout: 60_000 }, async () => {
    const { menu, scene } = await fixture("spice-route", "a4-editorial-warm");
    const style = getStyle(scene.style.id);
    const { fit, issues } = await fitAndCheck(menu, neutral(scene));
    expect(issues).toEqual([]);
    expect(fit.spacing).toBeGreaterThan(1);
    expect(fit.ops).toContainEqual({ op: "add", path: "/canvas/spacing", value: fit.spacing });
    const tight = await fitScene(browser, { menu, scene: neutral(scene), style }, { maxSpacing: 1 });
    expect(tight.spacing).toBe(1);
    expect(tight.ops.some((op) => op.path === "/canvas/spacing")).toBe(false);
  });

  it("leaves spacing alone when the columns are already full", { timeout: 60_000 }, async () => {
    const { menu, scene } = await fixture("tandoor-lane", "a4-editorial-warm");
    const { fit, issues } = await fitAndCheck(menu, neutral(scene));
    expect(issues).toEqual([]);
    expect(fit.spacing).toBeLessThan(1.2);
  });

  it("returns patch operations that a later fit leaves unchanged", { timeout: 60_000 }, async () => {
    const { menu, scene } = await fixture("corner-kettle", "a5-counter-card");
    const { fitted } = await fitAndCheck(menu, neutral(scene));
    const again = await fitScene(browser, { menu, scene: fitted, style: getStyle(fitted.style.id) });
    expect(again.ops).toEqual([]);
  });
});
