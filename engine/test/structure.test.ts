import { join } from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Brief } from "../src/brief/schema";
import { launchBrowser } from "../src/export/export";
import { loadMenu } from "../src/fixtures/load";
import { editMenu } from "../src/patch/apply";
import { planScene } from "../src/plan/planner";
import { newProject, ProjectEditor } from "../src/project/editor";
import { contentOps, structureKey, type ContentAction, type Project } from "../src/project/project";
import type { MenuDocument, Scene } from "../src/schema";
import { renderScene } from "../src/renderer";
import { getStyle } from "../src/styles";

const FIXTURES = join(import.meta.dirname, "..", "fixtures");
let browser: Browser;
let poster: Project;
let menu: MenuDocument;

async function makeProject(doc: MenuDocument, formats: Brief["formats"]): Promise<Project> {
  const brief: Brief = { menu: doc, formats, style: "editorial-warm", styleFromOwner: true, tone: [], questions: [], assumptions: [] };
  const scenes: Record<string, Scene> = {};
  for (const format of formats) scenes[format] = (await planScene({ browser, brief, format })).scene!;
  return newProject({ menu: doc, style: "editorial-warm", scenes, now: new Date("2026-12-10T10:00:00Z") });
}

beforeAll(async () => {
  browser = await launchBrowser();
  menu = await loadMenu(join(FIXTURES, "spice-route", "menu.json"));
  poster = await makeProject(await loadMenu(join(FIXTURES, "new-hours", "menu.json")), ["a4", "instagram-post"]);
}, 180_000);
afterAll(async () => {
  await browser?.close();
});

const editor = () => new ProjectEditor(browser, structuredClone(poster));
const apply = (doc: MenuDocument, action: ContentAction) => editMenu(doc, contentOps(doc, action), "user");
const html = (p: Project, format: string) => renderScene({ menu: p.menu, scene: p.scenes[format]!, style: getStyle(p.style) });
const boundTo = (scene: Scene, path: string) => Object.entries(scene.nodes).find(([, n]) => "bind" in n && n.bind === path)?.[0];
const CHART = { type: "chart" as const, text: "Visits by day", rows: [{ label: "Mon", value: 120 }, { label: "Tue", value: 95 }, { label: "Wed", value: 140 }] };

describe("content structure", () => {
  it("adds, moves and removes lines and figures, with ids that say what they are", () => {
    const doc = poster.menu;
    let next = apply(doc, { type: "add-block", block: CHART, after: "headline" });
    expect(next.blockOrder.slice(0, 2)).toEqual(["headline", "chart"]);
    next = apply(next, { type: "add-block", block: { ...CHART, text: "Visits by hour" } });
    expect(next.blockOrder.at(-1)).toBe("chart-2");
    next = apply(next, { type: "add-block", block: { type: "text", role: "kicker", text: "Notice" }, after: null });
    expect(next.blockOrder[0]).toBe("kicker");
    next = apply(next, { type: "move-block", block: "chart-2", to: 1 });
    expect(next.blockOrder.slice(0, 3)).toEqual(["kicker", "chart-2", "headline"]);
    next = apply(next, { type: "remove-block", block: "chart-2" });
    expect(next.blocks["chart-2"]).toBeUndefined();
    expect(next.blockOrder).not.toContain("chart-2");
  });

  it("changes a block's type, and refuses a table with ragged rows", () => {
    const next = apply(poster.menu, { type: "set-block", block: "emergency", value: { type: "text", role: "fine-print", text: "Emergency: call 98450 12345" } });
    expect(next.blocks.emergency).toMatchObject({ type: "text", role: "fine-print" });
    expect(() => contentOps(poster.menu, { type: "set-block", block: "weekdays", value: { type: "table", head: ["Day", "Hours"], rows: [["Mon"]] } })).toThrow(/one cell per column/);
  });

  it("changes the kind: a placeholder name follows it, and a poster's lines cannot become a menu", () => {
    const unnamed = { ...poster.menu, title: "Announcement", titleUnset: true };
    const chart = apply(unnamed, { type: "set-kind", kind: "chart" });
    expect(chart).toMatchObject({ kind: "chart", title: "Chart", titleUnset: true });
    // A business's own name stays.
    expect(apply(poster.menu, { type: "set-kind", kind: "event" })).toMatchObject({ kind: "event", title: poster.menu.title });
    expect(() => contentOps(poster.menu, { type: "set-kind", kind: "menu" })).toThrow(/remove the poster's lines/);
    // A menu becomes an offer poster with its dishes as the list; back again, it prints its title.
    const offer = apply({ ...menu, title: "Our menu" }, { type: "set-kind", kind: "offer" });
    expect(offer).toMatchObject({ kind: "offer", title: "Special offer", titleUnset: true });
    expect(apply(offer, { type: "set-kind", kind: "menu" })).toMatchObject({ kind: "menu", title: "Our menu" });
    expect(apply(offer, { type: "set-kind", kind: "menu" }).titleUnset).toBeUndefined();
    // A list takes no poster lines.
    expect(() => contentOps(menu, { type: "add-block", block: CHART })).toThrow(/make it a poster first/);
  });

  it("adds, renames, moves and removes sections, and moves items between them", () => {
    let next = apply(menu, { type: "add-section", name: "Chef specials", after: menu.sectionOrder[0]! });
    expect(next.sectionOrder[1]).toBe("chef-specials");
    const dish = menu.sections[menu.sectionOrder[0]!]!.order[0]!;
    next = apply(next, { type: "move-item", item: dish, section: "chef-specials" });
    expect(next.sections["chef-specials"]!.order).toEqual([dish]);
    expect(next.sections[menu.sectionOrder[0]!]!.order).not.toContain(dish);
    next = apply(next, { type: "rename-section", section: "chef-specials", name: "Sweets" });
    expect(next.sections["chef-specials"]!.name).toBe("Sweets");
    next = apply(next, { type: "move-section", section: "chef-specials", to: 0 });
    expect(next.sectionOrder[0]).toBe("chef-specials");
    next = apply(next, { type: "remove-section", section: "chef-specials" });
    expect(next.items[dish]).toBeUndefined();
    expect(next.sectionOrder).not.toContain("chef-specials");
    // Moving within a section reorders it.
    const [sid] = menu.sectionOrder;
    const order = menu.sections[sid!]!.order;
    expect(apply(menu, { type: "move-item", item: order[0]!, section: sid!, to: 1 }).sections[sid!]!.order.slice(0, 2)).toEqual([order[1], order[0]]);
  });

  it("sets notes and the subtitle, and knows which edits change the layout's structure", () => {
    const noted = apply(menu, { type: "set-notes", notes: ["GST extra"] });
    expect(noted.notes).toEqual(["GST extra"]);
    expect(apply(noted, { type: "set-subtitle", subtitle: "Dinner" }).subtitle).toBe("Dinner");
    expect(apply({ ...noted, subtitle: "Dinner" }, { type: "set-subtitle", subtitle: null }).subtitle).toBeUndefined();
    // Words and prices fit in place; parts, sections and kinds lay out again.
    expect(structureKey(apply(menu, { type: "set-price", item: "butter-chicken", variant: 0, amount: 999 }))).toBe(structureKey(menu));
    expect(structureKey(apply(poster.menu, { type: "set-block-text", block: "headline", text: "New hours" }))).toBe(structureKey(poster.menu));
    expect(structureKey(apply(poster.menu, { type: "add-block", block: CHART }))).not.toBe(structureKey(poster.menu));
    expect(structureKey(apply(menu, { type: "add-section", name: "Sides" }))).not.toBe(structureKey(menu));
  });
});

describe("laying out again", () => {
  it("adds a chart to every format and keeps an element the owner placed by hand", async () => {
    const e = editor();
    const headline = boundTo(e.project.scenes.a4!, "content:/blocks/headline/text")!;
    await e.apply({ type: "move-node", format: "a4", node: headline, rect: { x: 20, y: 30, w: 150, h: 40 }, snapped: [] });
    const { project, relaid, notes } = await e.apply({ type: "add-block", block: CHART });
    expect(relaid).toEqual(["a4", "instagram-post"]);
    for (const f of project.formats) expect(boundTo(project.scenes[f]!, "content:/blocks/chart")).toBeDefined();
    expect(html(project, "a4")).toContain("Visits by day");
    const kept = project.scenes.a4!.nodes[headline]!;
    expect(kept.placement).toBe("manual");
    expect(kept.frame).toMatchObject({ x: 20, y: 30, w: 150, h: 40 });
    expect(notes).toEqual([]);
    // One undo takes the chart away again, layout and all.
    await e.apply({ type: "undo" });
    expect(boundTo(e.project.scenes.a4!, "content:/blocks/chart")).toBeUndefined();
  }, 120_000);

  it("removes a line from the design, and changes the kind", async () => {
    const e = editor();
    await e.apply({ type: "remove-block", block: "emergency" });
    for (const f of e.project.formats) expect(Object.values(e.project.scenes[f]!.nodes).some((n) => "bind" in n && n.bind?.includes("/blocks/emergency"))).toBe(false);
    const { project, relaid } = await e.apply({ type: "set-kind", kind: "event" });
    expect(project.menu.kind).toBe("event");
    expect(relaid).toHaveLength(2);
  }, 120_000);

  it("adds and removes a format with the project's colours, and undoes both", async () => {
    const e = editor();
    await e.apply({ type: "set-colours", accent: "#1D6B4F" });
    expect(Object.values(e.project.scenes).every((s) => s.style.overrides.accent === "#1D6B4F")).toBe(true);
    const { project } = await e.apply({ type: "add-format", format: "instagram-story" });
    expect(project.formats).toEqual(["a4", "instagram-post", "instagram-story"]);
    expect(project.scenes["instagram-story"]!.style.overrides.accent).toBe("#1D6B4F");
    expect(html(project, "instagram-story")).toContain("Green Leaf");
    await expect(e.apply({ type: "add-format", format: "a4" })).rejects.toThrow(/already/);
    await e.apply({ type: "remove-format", format: "a4" });
    expect(e.project.formats).toEqual(["instagram-post", "instagram-story"]);
    expect(e.project.scenes.a4).toBeUndefined();
    await e.apply({ type: "undo" });
    await e.apply({ type: "undo" });
    expect(e.project.formats).toEqual(["a4", "instagram-post"]);
    await e.apply({ type: "set-colours", accent: null });
    expect(e.project.scenes.a4!.style.overrides.accent).toBeUndefined();
  }, 180_000);

  it("keeps a chosen layout and page count through a content change", async () => {
    const e = editor();
    await e.apply({ type: "set-layout", format: "a4", composition: "poster-photo" });
    expect(e.project.scenes.a4!.chosen).toEqual({ composition: "poster-photo" });
    expect(Object.values(e.project.scenes.a4!.nodes).some((n) => n.type === "image")).toBe(true);
    await e.apply({ type: "set-pages", format: "instagram-post", pages: 2 });
    await e.apply({ type: "add-block", block: { type: "text", role: "body", text: "Home delivery as usual" } });
    expect(e.project.scenes.a4!.chosen).toEqual({ composition: "poster-photo" });
    expect(e.project.scenes["instagram-post"]!.pages).toBe(2);
    await expect(e.apply({ type: "set-layout", format: "a4", composition: "masthead-columns" })).rejects.toThrow(/not available/);
    // A chart leaves a photo layout no room: the choice is let go with a note, and the A4 stays.
    const { project, notes } = await e.apply({ type: "add-block", block: CHART });
    expect(project.formats).toContain("a4");
    expect(project.scenes.a4!.chosen).toBeUndefined();
    expect(notes.join(" ")).toMatch(/A4 poster layout you chose does not suit/);
    await expect(e.apply({ type: "set-layout", format: "a4", composition: "poster-photo" })).rejects.toThrow(/does not suit this content on the A4 poster/);
    await e.apply({ type: "set-layout", format: "a4", composition: "poster-type" });
    await e.apply({ type: "set-layout", format: "a4", composition: null });
    expect(e.project.scenes.a4!.chosen).toBeUndefined();
  }, 180_000);

  it("lays a menu out again when a section is added and filled", async () => {
    const p = await makeProject(menu, ["a4"]);
    const e = new ProjectEditor(browser, p);
    await e.apply({ type: "add-section", name: "Sweets" });
    expect(e.project.issues.a4).toBeDefined();
    const { project, relaid } = await e.apply({ type: "add-dish", section: "sweets", name: "Rasmalai", amount: 120 });
    expect(relaid).toEqual(["a4"]);
    expect(html(project, "a4")).toContain("Rasmalai");
    expect(html(project, "a4")).toContain("Sweets");
  }, 120_000);
});
