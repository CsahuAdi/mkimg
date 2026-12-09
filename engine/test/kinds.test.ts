import { join } from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Brief } from "../src/brief/schema";
import { defaultPlan } from "../src/compose/auto";
import { checkPlan, compositionsFor, posterParts } from "../src/compose/compositions";
import { FORMAT_IDS } from "../src/compose/formats";
import { launchBrowser } from "../src/export/export";
import { loadMenu } from "../src/fixtures/load";
import { formatLabel, kindOf } from "../src/kinds";
import { layoutIssues, planScene } from "../src/plan/planner";
import { newProject, ProjectEditor } from "../src/project/editor";
import { renderScene } from "../src/renderer";
import { blockStrings, MenuDocument, type Scene } from "../src/schema";
import { getStyle } from "../src/styles";
import { escapeHtml } from "../src/renderer/util";
import { FIXTURES, render } from "./helpers";

const load = (id: string) => loadMenu(join(FIXTURES, id, "menu.json"));

describe("content kinds", () => {
  it("defaults an old menu document to the menu kind, with no blocks", async () => {
    const menu = await load("spice-route");
    expect(menu.kind).toBe("menu");
    expect(menu.blocks).toEqual({});
    expect(kindOf(menu).layout).toBe("list");
  });

  it("keeps blocks and their order in step", async () => {
    const menu = await load("jazz-night");
    const orphan = MenuDocument.safeParse({ ...menu, blockOrder: menu.blockOrder.slice(1) });
    expect(orphan.success).toBe(false);
    const ghost = MenuDocument.safeParse({ ...menu, blockOrder: [...menu.blockOrder, "nowhere"] });
    expect(ghost.success).toBe(false);
  });

  it("names formats the way the owner would", () => {
    expect(formatLabel("menu", "a4")).toBe("A4 menu");
    expect(formatLabel("price-list", "a4")).toBe("A4 price list");
    expect(formatLabel("event", "a5")).toBe("A5 flyer");
  });

  it("sorts a poster's blocks into the parts the compositions place", async () => {
    const parts = posterParts(await load("diwali-sale"));
    expect(parts.headline).toBeDefined();
    expect(parts.offer).toBeDefined();
    expect(parts.cta).toBeDefined();
    expect(parts.kickers).toHaveLength(1);
    expect(parts.fine.length).toBeGreaterThan(0);
  });

  it("offers poster compositions only to poster kinds", async () => {
    expect(compositionsFor("a4", "editorial-warm", "poster")).toEqual(["poster-type", "poster-photo", "poster-band"]);
    expect(compositionsFor("a4", "editorial-warm")).not.toContain("poster-type");
    const menu = await load("jazz-night");
    const plan = { ...defaultPlan(menu, "a4", "editorial-warm"), composition: "masthead-columns" as const };
    expect(checkPlan(menu, "a4", "editorial-warm", plan).join()).toMatch(/poster/);
    // The band is built around an offer line; an event has none.
    const band = { ...defaultPlan(menu, "a4", "editorial-warm"), composition: "poster-band" as const, hero: "none" as const };
    expect(checkPlan(menu, "a4", "editorial-warm", band).join()).toMatch(/offer line/);
    const sale = await load("diwali-sale");
    expect(defaultPlan(sale, "a4", "editorial-warm").composition).toBe("poster-band");
  });
});

describe("posters lay out", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await launchBrowser();
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
  });

  it.each(["diwali-sale", "jazz-night", "new-hours"])("%s fits every format with no layout issues, printing every line", async (id) => {
    const menu = await load(id);
    const brief: Brief = { menu, formats: [...FORMAT_IDS], style: "street-bold", styleFromOwner: true, tone: [], questions: [], assumptions: [] };
    for (const format of FORMAT_IDS) {
      const result = await planScene({ browser, brief, format });
      expect(result.scene, `${id} ${format}`).toBeDefined();
      expect(layoutIssues(result.issues), `${id} ${format}`).toEqual([]);
      // Principle 8: every block is the owner's, and a poster drops none of them.
      const html = render(menu, result.scene!);
      for (const blockId of menu.blockOrder) for (const words of blockStrings(menu.blocks[blockId]!)) expect(html, `${id} ${format} ${blockId}`).toContain(escapeHtml(words));
      // The headline stays well above the details however the page's type grows.
      const scene = result.scene!;
      const style = getStyle("street-bold");
      // Found by what they show, not by id: on a page sequence, later pages prefix their ids.
      const pt = (nodeId: string) => {
        const bind = `content:/blocks/${nodeId.replace(/^block-/, "")}/text`;
        const n = Object.values(scene.nodes).find((x) => "bind" in x && x.bind === bind);
        if (!n || n.type !== "text") throw new Error(nodeId);
        const size = style.roles[n.role].sizePt * scene.canvas.typeScale * (n.textScale ?? 1);
        return n.fit ? Math.min(Math.max(size, n.fit.minPt), n.fit.maxPt) : size;
      };
      const parts = posterParts(menu);
      for (const d of parts.details) expect(pt(`block-${parts.headline}`), `${id} ${format} ${d}`).toBeGreaterThanOrEqual(1.5 * pt(`block-${d}`));
    }
  }, 120_000);

  it("edits a poster line once and every format refits to it", async () => {
    const menu = await load("jazz-night");
    const brief: Brief = { menu, formats: ["a4", "instagram-story"], style: "clean-modern", styleFromOwner: true, tone: [], questions: [], assumptions: [] };
    const scenes: Record<string, Scene> = {};
    for (const format of brief.formats) scenes[format] = (await planScene({ browser, brief, format })).scene!;
    const editor = new ProjectEditor(browser, newProject({ menu, style: "clean-modern", scenes }));
    const headline = posterParts(menu).headline!;
    const text = "Jazz Night with the Riverside Trio and Special Guests from Chennai";
    const { project, refit } = await editor.apply({ type: "set-block-text", block: headline, text });
    expect(refit).toEqual(["a4", "instagram-story"]);
    for (const format of brief.formats) {
      expect(renderScene({ menu: project.menu, scene: project.scenes[format]!, style: getStyle("clean-modern") })).toContain(text);
      expect(project.issues[format]?.filter((i) => i.kind === "overflow") ?? []).toEqual([]);
    }
    await expect(editor.apply({ type: "set-block-text", block: "nowhere", text: "Hi" })).rejects.toThrow(/No line/);
  }, 120_000);

  it("moves the QR code with the call to action's link, and removes it with the link", async () => {
    const menu = await load("diwali-sale");
    const cta = posterParts(menu).cta!;
    const old = (menu.blocks[cta] as { url: string }).url;
    const brief: Brief = { menu, formats: ["a4"], style: "editorial-warm", styleFromOwner: true, menuUrl: old, tone: [], questions: [], assumptions: [] };
    const scene = (await planScene({ browser, brief, format: "a4" })).scene!;
    expect(Object.values(scene.nodes).some((n) => n.type === "qr" && n.url === old)).toBe(true);
    const editor = new ProjectEditor(browser, newProject({ menu, style: "editorial-warm", scenes: { "a4": scene } }));
    const moved = await editor.apply({ type: "set-block-url", block: cta, url: "https://kala.example/offers" });
    const qrs = (p: typeof moved.project) => Object.values(p.scenes["a4"]!.nodes).filter((n) => n.type === "qr");
    expect(qrs(moved.project).map((n) => n.type === "qr" && n.url)).toEqual(["https://kala.example/offers"]);
    const gone = await editor.apply({ type: "set-block-url", block: cta, url: null });
    expect(qrs(gone.project)).toEqual([]);
    expect(gone.project.menu.blocks[cta]).not.toHaveProperty("url");
  }, 120_000);
});
