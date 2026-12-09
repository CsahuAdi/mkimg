import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Brief } from "../src/brief/schema";
import { defaultPlan } from "../src/compose/auto";
import { buildScene, COMPOSITIONS, type LayoutPlan } from "../src/compose/compositions";
import { FORMATS, type FormatId } from "../src/compose/formats";
import { paginatePoster } from "../src/compose/paginate";
import { coverageIssues, exportScene, launchBrowser, openScenePage } from "../src/export/export";
import { loadMenu } from "../src/fixtures/load";
import { layoutIssues, planScene } from "../src/plan/planner";
import { newProject, ProjectEditor, rangeOps } from "../src/project/editor";
import { applySceneOps } from "../src/patch/apply";
import { type MenuDocument, Scene } from "../src/schema";
import { getStyle } from "../src/styles";
import { FIXTURES, render } from "./helpers";

const load = (id: string) => loadMenu(join(FIXTURES, id, "menu.json"));

/** festive-sales with a chart long enough to need splitting. */
async function longChart(): Promise<MenuDocument> {
  const menu = await load("festive-sales");
  const chart = menu.blocks.sales!;
  if (chart.type !== "chart") throw new Error("fixture changed");
  const rows = Array.from({ length: 12 }, (_, i) => ({ label: `Store ${i + 1}`, value: (i + 1) * 40 }));
  return { ...menu, blocks: { ...menu.blocks, sales: { ...chart, rows } } };
}

function paged(menu: MenuDocument, format: FormatId, pages: number, style = "clean-modern"): Scene {
  const plan: LayoutPlan = { ...defaultPlan(menu, format, style), pages };
  return Scene.parse(buildScene({ menu, format, style: getStyle(style), plan }));
}

describe("page sequences", () => {
  it("spreads a poster over pages: headline first, call to action last, every block once", async () => {
    const menu = await load("vaccine-camp");
    const plan = defaultPlan(menu, "instagram-post", "editorial-warm");
    const ctx = { menu, format: FORMATS["instagram-post"], style: getStyle("editorial-warm"), plan };
    const pages = paginatePoster(ctx, COMPOSITIONS[plan.composition].poster!, 2);
    expect(pages).toHaveLength(2);
    expect(pages[0]!.cover).toBe(true);
    expect(pages[1]!.cover).toBe(false);
    const placed = pages.flatMap((p) => p.blocks);
    expect([...placed].sort()).toEqual([...menu.blockOrder].sort());
    expect(new Set(placed).size).toBe(placed.length);
    // The fine print and notes close the sequence.
    const fine = menu.blockOrder.filter((id) => menu.blocks[id]!.type === "text" && (menu.blocks[id] as { role: string }).role === "fine-print");
    for (const id of fine) expect(pages.at(-1)!.blocks).toContain(id);
  });

  it("splits a long chart between rows, two or more a page, each row exactly once", async () => {
    const menu = await longChart();
    const scene = paged(menu, "instagram-post", 3);
    expect(scene.pages).toBeGreaterThan(1);
    const pieces = Object.values(scene.nodes).filter((n) => n.type === "chart");
    expect(pieces.length).toBeGreaterThan(1);
    const ranges = pieces.map((n) => (n.type === "chart" ? n.range! : [0, 0])).sort((a, b) => a[0]! - b[0]!);
    expect(ranges[0]![0]).toBe(0);
    expect(ranges.at(-1)![1]).toBe(12);
    for (let i = 1; i < ranges.length; i++) expect(ranges[i]![0]).toBe(ranges[i - 1]![1]);
    for (const [a, b] of ranges) expect(b! - a!).toBeGreaterThanOrEqual(2);
    expect(coverageIssues(menu, scene)).toEqual([]);
  });

  it("checks that nodes sit on a page the scene has, with their group", async () => {
    const menu = await load("vaccine-camp");
    const scene = paged(menu, "instagram-post", 2);
    const id = Object.keys(scene.nodes).find((k) => k.startsWith("p2-"))!;
    const broken = structuredClone(scene);
    broken.nodes[id]!.page = 4;
    expect(Scene.safeParse(broken).success).toBe(false);
  });

  it("renders one page per sheet; steps keep counting, tables repeat their header, a chart keeps one scale", async () => {
    const menu = await longChart();
    const scene = paged(menu, "instagram-post", 3);
    const html = render(menu, scene);
    expect(html.match(/<main class="ms-page"/g)).toHaveLength(scene.pages);
    // Bars on every page are shares of the whole chart's largest value.
    expect(new Set([...html.matchAll(/data-max="(\d+)"/g)].map((m) => m[1]))).toEqual(new Set(["480"]));

    const camp = await load("vaccine-camp");
    const how = camp.blocks.how!;
    const times = camp.blocks.times!;
    if (how.type !== "steps" || times.type !== "table") throw new Error("fixture changed");
    const steps = { ...camp, blocks: { ...camp.blocks, how: { ...how, items: [...how.items, "Collect your card", "Book the second dose", "Tell a neighbour"] }, times: { ...times, rows: [...times.rows, ...times.rows, ...times.rows] } } };
    const split = Scene.parse({
      ...paged(steps, "instagram-post", 2),
    });
    const stepNodes = Object.values(split.nodes).filter((n) => n.type === "steps");
    const later = stepNodes.find((n) => n.type === "steps" && n.range && n.range[0] > 0);
    const out = render(steps, split);
    if (later && later.type === "steps") expect(out).toContain(`counter-reset:ms-step ${later.range![0]}`);
    const tables = Object.values(split.nodes).filter((n) => n.type === "table");
    expect(out.match(/<thead>/g)!.length).toBe(tables.length);
    expect(coverageIssues(steps, split)).toEqual([]);
  });

  it("reports content no page shows, and content shown twice", async () => {
    const menu = await longChart();
    const scene = paged(menu, "instagram-post", 3);
    const [first, second] = Object.entries(scene.nodes).filter(([, n]) => n.type === "chart");
    const dropped = structuredClone(scene);
    delete dropped.nodes[second![0]];
    expect(coverageIssues(menu, dropped).map((i) => i.kind)).toContain("dropped-content");
    const twice = structuredClone(scene);
    const node = twice.nodes[first![0]]!;
    if (node.type === "chart") node.range = [0, 12];
    expect(coverageIssues(menu, twice).map((i) => i.kind)).toContain("repeated-content");
  });

  it("deals a split figure out again when its rows change", async () => {
    const menu = await longChart();
    const scene = paged(menu, "instagram-post", 3);
    const chart = menu.blocks.sales!;
    if (chart.type !== "chart") throw new Error("fixture changed");
    const more = { ...menu, blocks: { ...menu.blocks, sales: { ...chart, rows: [...chart.rows, { label: "Store 13", value: 10 }, { label: "Store 14", value: 20 }] } } };
    expect(coverageIssues(more, scene).map((i) => i.kind)).toContain("dropped-content");
    expect(coverageIssues(more, applySceneOps(scene, rangeOps(scene, more)))).toEqual([]);
    const fewer = { ...menu, blocks: { ...menu.blocks, sales: { ...chart, rows: chart.rows.slice(0, 3) } } };
    expect(coverageIssues(fewer, applySceneOps(scene, rangeOps(scene, fewer)))).toEqual([]);
  });
});

describe("menus across pages", () => {
  const dishes = (menu: MenuDocument) => menu.sectionOrder.flatMap((id) => menu.sections[id]!.order.filter((i) => menu.items[i]!.available));

  it("runs a long menu over both sides of an A4 sheet, title first, notes last, every dish once", async () => {
    const menu = await load("annapurna");
    const plan: LayoutPlan = { ...defaultPlan(menu, "a4", "editorial-warm"), composition: "text-only", hero: "none", pages: 2 };
    const scene = Scene.parse(buildScene({ menu, format: "a4", style: getStyle("editorial-warm"), plan }));
    expect(scene.pages).toBe(2);
    expect(scene.nodes.title!.page).toBe(0);
    expect(Object.values(scene.nodes).some((n) => n.type === "text" && n.bind === "content:/notes" && n.page === 1)).toBe(true);
    const html = render(menu, scene);
    for (const id of dishes(menu)) expect(html.split(`data-item-id="${id}"`).length - 1, id).toBe(1);
    expect(coverageIssues(menu, scene)).toEqual([]);
  });

  it("splits a section between dishes on a carousel, repeating its heading, and turns a promo into the whole menu", async () => {
    const menu = await load("annapurna");
    const scene = paged(menu, "portrait-post", 8, "street-bold");
    const split = Object.values(scene.nodes).filter((n) => n.type === "item-list" && n.range);
    expect(split.length).toBeGreaterThan(0);
    for (const n of split) if (n.type === "item-list") expect(n.range![1] - n.range![0]).toBeGreaterThanOrEqual(2);
    expect(coverageIssues(menu, scene)).toEqual([]);
    // A single post shows a selection; the carousel shows every section.
    const spice = await load("spice-route");
    const bound = (sc: Scene) => new Set(Object.values(sc.nodes).flatMap((n) => (n.type === "item-list" ? [n.bind] : [])));
    expect(bound(paged(spice, "instagram-post", 2, "editorial-warm")).size).toBe(spice.sectionOrder.length);
  });

  it("deals a split section out again when dishes are added or hidden", async () => {
    const menu = await load("annapurna");
    const scene = paged(menu, "portrait-post", 8, "street-bold");
    const [piece] = Object.values(scene.nodes).filter((n) => n.type === "item-list" && n.range);
    if (!piece || piece.type !== "item-list") throw new Error("no split section");
    const sectionId = piece.bind.replace("content:/sections/", "");
    const section = menu.sections[sectionId]!;
    const hidden = { ...menu, items: Object.fromEntries(Object.entries(menu.items).map(([id, it]) => [id, section.order.slice(0, -2).includes(id) ? { ...it, available: false } : it])) };
    const fixed = Scene.parse(applySceneOps(scene, rangeOps(scene, hidden)));
    expect(coverageIssues(hidden, fixed)).toEqual([]);
    const added = { ...menu, items: { ...menu.items, extra: { name: "Extra dish", prices: [{ amount: 99 }], available: true, tags: [], addons: [] } }, sections: { ...menu.sections, [sectionId]: { ...section, order: [...section.order, "extra"] } } } as MenuDocument;
    expect(coverageIssues(added, Scene.parse(applySceneOps(scene, rangeOps(scene, added))))).toEqual([]);
  });
});

describe("page sequences in the browser", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await launchBrowser();
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
  });

  it("turns a square post too full for one page into a clean carousel, exported page by page", async () => {
    const menu = await load("vaccine-camp");
    const brief: Brief = { menu, formats: ["instagram-post"], style: "editorial-warm", styleFromOwner: true, tone: [], questions: [], assumptions: [] };
    const result = await planScene({ browser, brief, format: "instagram-post" });
    expect(result.scene!.pages).toBeGreaterThan(1);
    expect(layoutIssues(result.issues)).toEqual([]);
    const out = await mkdtemp(join(tmpdir(), "pages-"));
    const { files } = await exportScene(browser, { menu, scene: result.scene!, style: getStyle("editorial-warm") }, { outDir: out, basename: "post", formats: ["png"] });
    expect(files.pngPages).toHaveLength(result.scene!.pages);
  }, 120_000);

  it("checks each page against its own edges, and a split chart against one scale", async () => {
    const menu = await longChart();
    const scene = paged(menu, "instagram-post", 3);
    const sp = await openScenePage(browser, { menu, scene, style: getStyle("clean-modern") });
    try {
      const { issues, boxes } = await sp.measure();
      expect(issues.filter((i) => i.kind === "off-page" || i.kind === "chart-misdrawn")).toEqual([]);
      // Boxes are measured from their own page's corner.
      const later = Object.keys(scene.nodes).find((k) => k.startsWith("p2-"))!;
      expect(boxes[later]!.y).toBeLessThan(1080);
    } finally {
      await sp.close();
    }
  }, 60_000);

  it("lets the owner choose the page count, and keeps every row on it", async () => {
    const menu = await load("vaccine-camp");
    const brief: Brief = { menu, formats: ["slide"], style: "clean-modern", styleFromOwner: true, tone: [], questions: [], assumptions: [] };
    const scene = (await planScene({ browser, brief, format: "slide" })).scene!;
    const editor = new ProjectEditor(browser, newProject({ menu, style: "clean-modern", scenes: { slide: scene } }));
    const { project } = await editor.apply({ type: "set-pages", format: "slide", pages: 3 });
    expect(project.scenes.slide!.pages).toBe(3);
    expect(coverageIssues(project.menu, project.scenes.slide!)).toEqual([]);
    await expect(editor.apply({ type: "set-pages", format: "slide", pages: 11 })).rejects.toThrow();
  }, 120_000);
});
