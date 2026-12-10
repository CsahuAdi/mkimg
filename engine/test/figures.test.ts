import { join } from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Brief } from "../src/brief/schema";
import { defaultPlan } from "../src/compose/auto";
import { buildScene, posterParts } from "../src/compose/compositions";
import { FORMAT_IDS } from "../src/compose/formats";
import { contentNumbers, launchBrowser, normalizeNumber, openScenePage } from "../src/export/export";
import { loadMenu } from "../src/fixtures/load";
import { layoutIssues, planScene } from "../src/plan/planner";
import { newProject, ProjectEditor } from "../src/project/editor";
import { MenuDocument, Scene } from "../src/schema";
import { getStyle } from "../src/styles";
import { FIXTURES, render } from "./helpers";

const load = (id: string) => loadMenu(join(FIXTURES, id, "menu.json"));

describe("figure blocks", () => {
  it("checks a table's rows against its columns, and a chart has at least two bars", async () => {
    const menu = await load("vaccine-camp");
    const times = menu.blocks.times!;
    if (times.type !== "table") throw new Error("fixture changed");
    const ragged = { ...menu, blocks: { ...menu.blocks, times: { ...times, rows: [...times.rows, ["Sunday"]] } } };
    expect(MenuDocument.safeParse(ragged).success).toBe(false);
    const sales = await load("festive-sales");
    const chart = sales.blocks.sales!;
    if (chart.type !== "chart") throw new Error("fixture changed");
    const single = { ...sales, blocks: { ...sales.blocks, sales: { ...chart, rows: chart.rows.slice(0, 1) } } };
    expect(MenuDocument.safeParse(single).success).toBe(false);
  });

  it("gathers stats into one set and keeps charts, steps and tables in the owner's order", async () => {
    expect(posterParts(await load("exam-results")).figures).toEqual([{ type: "stats", ids: ["students", "pass", "above95", "toppers"] }]);
    expect(posterParts(await load("vaccine-camp")).figures).toEqual([
      { type: "steps", id: "how" },
      { type: "table", id: "times" },
    ]);
    // Figures need the page: no photo by default.
    expect(defaultPlan(await load("festive-sales"), "instagram-post", "clean-modern").composition).toBe("poster-type");
  });

  it("knows every number the content holds, however it is written", async () => {
    expect(normalizeNumber("1,20,000")).toBe("120000");
    expect(normalizeNumber("12.50")).toBe("12.5");
    const numbers = contentNumbers(await load("festive-sales"));
    expect(numbers).toEqual(expect.arrayContaining(["120", "145", "310", "1480"]));
    expect(numbers).not.toContain("999");
  });

  it("draws bars from the data, one colour, each value at its tip", async () => {
    const menu = await load("festive-sales");
    const html = render(menu, Scene.parse(buildScene({ menu, format: "instagram-post", style: getStyle("clean-modern"), plan: defaultPlan(menu, "instagram-post", "clean-modern") })));
    expect(html.match(/class="ms-bar"/g)).toHaveLength(4);
    expect(html).toContain('data-value="1480" data-max="1480"');
    // Grouped for the owner's locale, never rounded or abbreviated.
    expect(html).toContain('<span class="ms-bar-value">1,480</span>');
  });
});

describe("figures lay out and check", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await launchBrowser();
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
  });

  const cases: [string, (typeof FORMAT_IDS)[number][]][] = [
    ["exam-results", ["a4", "instagram-post"]],
    ["festive-sales", ["a5", "instagram-story"]],
    ["vaccine-camp", ["a4", "table-tent"]],
  ];
  it.each(cases)("%s fits with no issues, and every number on the page is the owner's", async (id, formats) => {
    const menu = await load(id);
    const cta = Object.values(menu.blocks).find((b) => b.type === "cta" && b.url);
    const brief: Brief = { menu, formats, style: "editorial-warm", styleFromOwner: true, ...(cta && "url" in cta && cta.url ? { menuUrl: cta.url } : {}), tone: [], questions: [], assumptions: [] };
    for (const format of formats) {
      const result = await planScene({ browser, brief, format });
      expect(result.scene, `${id} ${format}`).toBeDefined();
      // unknown-number and chart-misdrawn are layout issues: none may be left.
      expect(layoutIssues(result.issues), `${id} ${format}`).toEqual([]);
    }
  }, 120_000);

  it("gives every stat on a page one size", async () => {
    const menu = await load("exam-results");
    const brief: Brief = { menu, formats: ["a4"], style: "clean-modern", styleFromOwner: true, tone: [], questions: [], assumptions: [] };
    const { scene } = await planScene({ browser, brief, format: "a4" });
    const scales = Object.values(scene!.nodes).filter((n) => n.type === "stat").map((n) => n.textScale);
    expect(scales).toHaveLength(4);
    expect(new Set(scales).size).toBe(1);
  }, 60_000);

  it("flags a number the content does not have, and a bar drawn to the wrong length", async () => {
    const menu = await load("festive-sales");
    const brief: Brief = { menu, formats: ["instagram-post"], style: "clean-modern", styleFromOwner: true, tone: [], questions: [], assumptions: [] };
    const { scene } = await planScene({ browser, brief, format: "instagram-post" });
    const sp = await openScenePage(browser, { menu, scene: scene!, style: getStyle("clean-modern") });
    try {
      expect((await sp.measure()).issues).toEqual([]);
      await sp.page.evaluate(() => {
        // A model "improving" the copy, and a bar nudged by hand.
        document.querySelector(".ms-bar-value")!.textContent = "999";
        (document.querySelectorAll<HTMLElement>(".ms-bar")[1]!).style.width = "80%";
      });
      const kinds = (await sp.measure()).issues.map((i) => i.kind);
      expect(kinds).toContain("unknown-number");
      expect(kinds).toContain("chart-misdrawn");
    } finally {
      await sp.close();
    }
  }, 60_000);

  it("edits a figure's data in every format, and turns it into another figure", async () => {
    const menu = await load("festive-sales");
    const brief: Brief = { menu, formats: ["instagram-post"], style: "clean-modern", styleFromOwner: true, tone: [], questions: [], assumptions: [] };
    const scene = (await planScene({ browser, brief, format: "instagram-post" })).scene!;
    const editor = new ProjectEditor(browser, newProject({ menu, style: "clean-modern", scenes: { "instagram-post": scene } }));
    const chart = menu.blocks.sales!;
    if (chart.type !== "chart") throw new Error("fixture changed");
    const rows = [...chart.rows, { label: "December", value: 900 }];
    await editor.apply({ type: "set-block", block: "sales", value: { ...chart, rows } });
    const html = render(editor.project.menu, editor.project.scenes["instagram-post"]!);
    expect(html).toContain("December");
    expect(html.match(/class="ms-bar"/g)).toHaveLength(5);
    // Fitted in place while the type stays; laid out again when it changes.
    const turned = await editor.apply({ type: "set-block", block: "sales", value: { type: "stat", value: "900", text: "cakes" } });
    expect(turned.relaid).toEqual(["instagram-post"]);
    expect(Object.values(turned.project.scenes["instagram-post"]!.nodes).some((n) => n.type === "stat" && n.bind === "content:/blocks/sales")).toBe(true);
    expect(Object.values(turned.project.scenes["instagram-post"]!.nodes).some((n) => n.type === "chart")).toBe(false);
  }, 60_000);
});
