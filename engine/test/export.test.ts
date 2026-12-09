import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exportScene, launchBrowser, type Issue } from "../src/export/export";
import type { MenuDocument, Scene } from "../src/schema";
import { getStyle } from "../src/styles";
import { allFixtures, clone, fixture } from "./helpers";

// Drives a real Chromium: the same engine the exporter ships with.
let browser: Browser;
let outDir: string;

beforeAll(async () => {
  browser = await launchBrowser();
  outDir = await mkdtemp(join(tmpdir(), "menu-studio-test-"));
}, 60_000);

afterAll(async () => {
  await browser?.close();
  if (outDir) await rm(outDir, { recursive: true, force: true });
});

async function issuesFor(menu: MenuDocument, scene: Scene, name: string): Promise<Issue[]> {
  const { report } = await exportScene(browser, { menu, scene, style: getStyle(scene.style.id) }, { outDir, basename: name, formats: [] });
  return report.issues;
}

describe("exporter", () => {
  it("renders every hand-written scene with zero issues", { timeout: 120_000 }, async () => {
    for (const { menu, scene } of await allFixtures()) {
      expect(await issuesFor(menu, scene, scene.id), scene.id).toEqual([]);
    }
  });

  it("writes HTML, a PDF at the canvas size and a 2× PNG", { timeout: 60_000 }, async () => {
    const { menu, scene } = await fixture("spice-route", "table-tent");
    const { files, report } = await exportScene(browser, { menu, scene, style: getStyle(scene.style.id) }, { outDir, basename: "tent" });
    const pdf = await readFile(files.pdf!);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    // 99 × 210 mm is 280.63 × 595.28 pt; Chrome rounds the page to whole CSS pixels.
    const [, w, h] = pdf.toString("latin1").match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/)!;
    expect(Number(w)).toBeCloseTo(280.63, 0);
    expect(Number(h)).toBeCloseTo(595.28, 0);
    const png = await readFile(files.png!);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([750, 1588]);
    expect(await readFile(files.html!, "utf8")).toContain('data-scene-id="spice-route-table-tent"');
    expect(report.measured.qr).toMatchObject({ w: expect.any(Number), h: expect.any(Number) });
    expect(report.renderKey).toMatch(/^[0-9a-f]{16}$/);
  });

  it("finds text that no longer fits its slot", { timeout: 60_000 }, async () => {
    const { menu, scene } = await fixture("spice-route", "table-tent");
    const cramped = clone(scene);
    cramped.nodes.mains!.slot = { col: [1, 6], row: [6, 6] };
    const issues = await issuesFor(menu, cramped, "cramped");
    expect(issues).toContainEqual(expect.objectContaining({ kind: "overflow", nodeId: "mains" }));
  });

  it("finds prices pushed off their dish's line, except in stacked lists", { timeout: 60_000 }, async () => {
    const { menu, scene } = await fixture("corner-kettle", "a4-clean-modern");
    const big = clone(scene);
    big.canvas.typeScale = 1.8;
    const wrapped = (await issuesFor(menu, big, "big")).filter((i) => i.kind === "price-wrapped").map((i) => i.itemId);
    expect(wrapped).toContain("masala-chai");
    const stacked = clone(big);
    const chai = stacked.nodes.chai!;
    if (chai.type !== "item-list") throw new Error("fixture changed: chai should be an item list");
    chai.variant = "stacked";
    const again = (await issuesFor(menu, stacked, "stacked")).filter((i) => i.kind === "price-wrapped").map((i) => i.itemId);
    expect(again).not.toContain("masala-chai");
  });

  it("finds a missing price, overlapping text, small type and a small QR code", { timeout: 60_000 }, async () => {
    const { menu, scene } = await fixture("spice-route", "table-tent");
    const draft = clone(menu);
    draft.items.kulfi!.prices = [];
    const messy = clone(scene);
    messy.nodes.notes!.slot = { col: [1, 4], row: [13, 14] };
    messy.canvas.typeScale = 0.8;
    messy.nodes.qr!.slot = { col: [6, 6], row: [14, 14] };
    const kinds = (await issuesFor(draft, messy, "messy")).map((i) => `${i.kind}:${i.nodeId}:${i.itemId ?? ""}`);
    expect(kinds).toContain("missing-price:desserts:kulfi");
    expect(kinds).toContain("overlap:desserts:");
    expect(kinds).toContain("small-type:notes:");
    expect(kinds).toContain("qr-too-small:qr:");
  });

  it("gives the same render key to the same content, whatever the history", async () => {
    const { menu, scene } = await fixture("spice-route", "table-tent");
    const { renderKey } = await import("../src/export/export");
    const style = getStyle(scene.style.id);
    const withHistory = clone(menu);
    withHistory.history = [{ at: "2026-12-06T10:00:00.000Z", author: "user", ops: [{ op: "replace", path: "/title", value: "x" }] }];
    expect(renderKey({ menu: withHistory, scene, style })).toBe(renderKey({ menu, scene, style }));
    const priced = clone(menu);
    priced.items.kulfi!.prices = [{ amount: 151 }];
    expect(renderKey({ menu: priced, scene, style })).not.toBe(renderKey({ menu, scene, style }));
  });
});
