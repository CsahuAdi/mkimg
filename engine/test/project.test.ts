import { join } from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Brief } from "../src/brief/schema";
import { launchBrowser } from "../src/export/export";
import { loadMenu } from "../src/fixtures/load";
import { planScene } from "../src/plan/planner";
import { exportProject, newProject, openIssues, ProjectEditor } from "../src/project/editor";
import { contentOps, type Project } from "../src/project/project";
import { describeSnapped, snapLines, snapRect } from "../src/project/snap";
import { renderScene } from "../src/renderer";
import type { Scene } from "../src/schema";
import { getStyle } from "../src/styles";

let browser: Browser;
let start: Project;

beforeAll(async () => {
  browser = await launchBrowser();
  const menu = await loadMenu(join(import.meta.dirname, "..", "fixtures", "spice-route", "menu.json"));
  const brief: Brief = { menu, formats: ["a4-menu", "instagram-post"], style: "editorial-warm", styleFromOwner: true, tone: [], questions: [], assumptions: [] };
  const scenes: Record<string, Scene> = {};
  for (const format of brief.formats) {
    const planned = await planScene({ browser, brief, format });
    scenes[format] = planned.scene!;
  }
  start = newProject({ menu, style: "editorial-warm", scenes, now: new Date("2026-12-09T10:00:00Z") });
}, 180_000);
afterAll(async () => {
  await browser?.close();
});

const editor = () => new ProjectEditor(browser, structuredClone(start));
const html = (p: Project, format: string) => renderScene({ menu: p.menu, scene: p.scenes[format]!, style: getStyle(p.style) });
const topLevelId = (scene: Scene) => {
  const grouped = new Set(Object.values(scene.nodes).flatMap((n) => (n.type === "group" ? n.children : [])));
  return Object.keys(scene.nodes).find((id) => !grouped.has(id) && id !== "title")!;
};

describe("content edits", () => {
  it("changes a price once and every format shows it", async () => {
    const e = editor();
    const { project, refit, ms } = await e.apply({ type: "set-price", item: "butter-chicken", variant: 0, amount: 455 });
    expect(refit).toEqual(["a4-menu", "instagram-post"]);
    expect(project.menu.items["butter-chicken"]!.prices[0]!.amount).toBe(455);
    expect(project.menu.history.at(-1)).toMatchObject({ author: "user" });
    // The A4 menu shows every dish; the post is a promo and shows the sections its plan picked.
    expect(html(project, "a4-menu")).toContain("455");
    const binds = (format: string) => Object.values(project.scenes[format]!.nodes).map((n) => ("bind" in n ? n.bind : ""));
    for (const format of project.formats) {
      if (binds(format).some((b) => b?.endsWith(":/sections/mains"))) expect(html(project, format)).toContain("455");
    }
    // The gate allows two minutes for a price change and every export; the change alone takes seconds.
    expect(ms).toBeLessThan(30_000);
  }, 60_000);

  it("adds and removes dishes, and gives a dish with no price its first one", async () => {
    const e = editor();
    await e.apply({ type: "add-dish", section: "mains", name: "Kulfi falooda" });
    expect(e.project.menu.items["kulfi-falooda"]!.prices).toEqual([]);
    expect(e.project.issues["a4-menu"]!.some((i) => i.kind === "missing-price" && i.itemId === "kulfi-falooda")).toBe(true);
    await e.apply({ type: "set-price", item: "kulfi-falooda", variant: 0, amount: 480 });
    expect(e.project.issues["a4-menu"]!.some((i) => i.kind === "missing-price")).toBe(false);
    await e.apply({ type: "remove-dish", item: "kulfi-falooda" });
    expect(e.project.menu.items["kulfi-falooda"]).toBeUndefined();
    expect(e.project.menu.sections.mains!.order).not.toContain("kulfi-falooda");
  }, 90_000);

  it("rejects edits to dishes that do not exist, and prices that are not there", () => {
    expect(() => contentOps(start.menu, { type: "set-name", item: "nope", name: "x" })).toThrow(/No dish/);
    expect(() => contentOps(start.menu, { type: "set-price", item: "butter-chicken", variant: 5, amount: 1 })).toThrow(/no price 6/);
  });
});

describe("layout edits", () => {
  it("makes a moved element Manual and the owner's, keeps it through a style change, and resets it", async () => {
    const e = editor();
    const id = topLevelId(e.project.scenes["a4-menu"]!);
    await e.apply({ type: "move-node", format: "a4-menu", node: id, rect: { x: 14, y: 40, w: 120, h: 86 }, snapped: ["margin"] });
    let node = e.project.scenes["a4-menu"]!.nodes[id]!;
    expect(node).toMatchObject({ placement: "manual", frame: { x: 14, y: 40, w: 120, h: 86 }, snapped: ["margin"] });
    expect(node.userSet).toEqual(expect.arrayContaining(["position", "size"]));
    expect(node.slot).toBeDefined();
    // The other format is untouched.
    expect(e.project.scenes["instagram-post"]).toEqual(start.scenes["instagram-post"]);

    await e.apply({ type: "set-style", style: "street-bold" });
    node = e.project.scenes["a4-menu"]!.nodes[id]!;
    expect(e.project.style).toBe("street-bold");
    expect(node).toMatchObject({ placement: "manual", frame: { x: 14, y: 40, w: 120, h: 86 } });

    await e.apply({ type: "reset-node", format: "a4-menu", node: id });
    node = e.project.scenes["a4-menu"]!.nodes[id]!;
    expect(node.placement).toBe("auto");
    expect(node.frame).toBeUndefined();
    expect(node.userSet).not.toContain("position");
  }, 120_000);

  it("flags a photo dragged over the dishes, without moving it back", async () => {
    const e = editor();
    await e.apply({ type: "move-node", format: "a4-menu", node: "hero", rect: { x: 14, y: 110, w: 182, h: 120 }, snapped: [] });
    expect(e.project.scenes["a4-menu"]!.nodes.hero).toMatchObject({ placement: "manual", frame: { y: 110 } });
    expect(e.project.issues["a4-menu"]!.some((i) => i.kind === "overlap" && i.nodeId === "hero")).toBe(true);
  }, 60_000);

  it("refuses to move an element a group lays out", async () => {
    const e = editor();
    const scene = e.project.scenes["a4-menu"]!;
    const child = Object.values(scene.nodes).flatMap((n) => (n.type === "group" ? n.children : []))[0]!;
    await expect(e.apply({ type: "move-node", format: "a4-menu", node: child, rect: { x: 0, y: 0, w: 10, h: 10 }, snapped: [] })).rejects.toThrow(/move that instead/);
  });
});

describe("undo and redo", () => {
  it("steps through whole actions, fit included", async () => {
    const e = editor();
    expect(e.canUndo).toBe(false);
    await e.apply({ type: "set-price", item: "butter-chicken", variant: 0, amount: 999 });
    const after = structuredClone(e.project);
    await e.apply({ type: "undo" });
    expect(e.project.menu).toEqual(start.menu);
    expect(e.project.scenes).toEqual(start.scenes);
    expect(e.canRedo).toBe(true);
    await e.apply({ type: "redo" });
    expect(e.project.menu).toEqual(after.menu);
    expect(e.project.scenes).toEqual(after.scenes);
    await expect(e.apply({ type: "redo" })).rejects.toThrow(/Nothing to redo/);
  }, 60_000);

  it("dismisses an issue without changing the design", async () => {
    const e = editor();
    await e.apply({ type: "add-dish", section: "mains", name: "Kulfi falooda" });
    const issue = openIssues(e.project)["a4-menu"]!.find((i) => i.kind === "missing-price")!;
    await e.apply({ type: "dismiss-issue", key: issue.key });
    expect(openIssues(e.project)["a4-menu"]!.some((i) => i.key === issue.key)).toBe(false);
  }, 60_000);
});

describe("export", () => {
  it("exports every format: PDF and PNG for print, PNG for screens", async () => {
    const out = join(import.meta.dirname, "..", "out", "test", "project-export");
    const files = await exportProject(browser, start, out);
    expect(files.map((f) => f.format)).toEqual(["a4-menu", "instagram-post"]);
    expect(files[0]!.files.map((f) => f.split(".").pop())).toEqual(["pdf", "png"]);
    expect(files[1]!.files.map((f) => f.split(".").pop())).toEqual(["png"]);
  }, 120_000);
});

describe("snapping", () => {
  const canvas = { w: 210, h: 297, grid: { cols: 12, rows: 24, gutter: 4, margin: 14 } };
  const lines = snapLines(canvas, { title: { x: 20, y: 14, w: 100, h: 20 } });

  it("snaps a moved box's edge or centre to the nearest line, keeping its size", () => {
    const r = snapRect({ x: 14.3, y: 34.1, w: 100, h: 50 }, "move", lines, 0.5);
    expect(r.rect).toEqual({ x: 14, y: 34, w: 100, h: 50 });
    expect(r.snapped).toEqual(["grid:col-1", "node:title"]);
    expect(describeSnapped(r.snapped)).toBe("Snapped to grid column 1 and the title");
  });

  it("snaps only the dragged edges on a resize", () => {
    const r = snapRect({ x: 40, y: 100, w: 155.6, h: 30 }, "e", lines, 0.5);
    expect(r.rect).toEqual({ x: 40, y: 100, w: 156, h: 30 });
    expect(r.snapped).toEqual(["grid:col-12-end"]);
  });

  it("leaves a box alone when nothing is near", () => {
    const r = snapRect({ x: 50.3, y: 150.2, w: 7, h: 7 }, "move", snapLines(canvas, {}), 0.1);
    expect(r.snapped).toEqual([]);
    expect(r.rect).toEqual({ x: 50.3, y: 150.2, w: 7, h: 7 });
  });

  it("names grid columns as the properties panel says them", () => {
    expect(describeSnapped(["grid:col-1", "node:title"], () => "title")).toBe("Snapped to grid column 1 and the title");
  });
});
