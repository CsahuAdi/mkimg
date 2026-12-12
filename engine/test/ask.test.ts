import { join } from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { source } from "../src/brief/guards";
import type { Brief } from "../src/brief/schema";
import { launchBrowser } from "../src/export/export";
import { loadMenu } from "../src/fixtures/load";
import { SearchError, type SearchResult, type SearchTool } from "../src/brief/search";
import { ScriptedModel } from "../src/llm/model";
import { planScene } from "../src/plan/planner";
import { askForChange, checkEdit, describeChanges, type EditContext, type EditDraft } from "../src/project/ask";
import { newProject, ProjectEditor, type BatchAction } from "../src/project/editor";
import { focusLabel, focusOf, suggestionsFor } from "../src/project/focus";
import type { Project } from "../src/project/project";
import type { Block, MenuDocument, Scene } from "../src/schema";

const FIXTURES = join(import.meta.dirname, "..", "fixtures");
let browser: Browser;
let poster: Project;
let menu: MenuDocument;

async function makeProject(doc: MenuDocument, formats: Brief["formats"], text = ""): Promise<Project> {
  const brief: Brief = { menu: doc, formats, style: "editorial-warm", styleFromOwner: true, tone: [], questions: [], assumptions: [] };
  const scenes: Record<string, Scene> = {};
  for (const format of formats) scenes[format] = (await planScene({ browser, brief, format })).scene!;
  return newProject({ menu: doc, style: "editorial-warm", scenes, source: { text }, now: new Date("2026-12-11T10:00:00Z") });
}

beforeAll(async () => {
  browser = await launchBrowser();
  menu = await loadMenu(join(FIXTURES, "spice-route", "menu.json"));
  poster = await makeProject(await loadMenu(join(FIXTURES, "new-hours", "menu.json")), ["a4", "instagram-post"], "Green Leaf Pharmacy\nNew opening hours from 1 January");
}, 180_000);
afterAll(async () => {
  await browser?.close();
});

/** One drafted action, with every field the model must send. */
function act(fields: Partial<EditDraft["actions"][number]> & { type: EditDraft["actions"][number]["type"] }): EditDraft["actions"][number] {
  return { ask: 0, target: null, text: null, line: null, after: null, position: null, section: null, prices: [], available: null, diet: null, notes: [], kind: null, format: null, style: null, paper: null, ink: null, accent: null, layout: null, pages: null, icon: null, ornament: null, divider: null, ...fields };
}
const line = (fields: Partial<NonNullable<EditDraft["actions"][number]["line"]>> & { type: NonNullable<EditDraft["actions"][number]["line"]>["type"] }) => ({
  text: "",
  url: null,
  date: null,
  value: null,
  rows: [],
  items: [],
  head: [],
  cells: [],
  ...fields,
});
const draft = (actions: EditDraft["actions"], extra: Partial<EditDraft> = {}): EditDraft => ({ asks: [], actions, research: [], rewrite: false, reply: "", ...extra });

const ctxOf = (p: Project): EditContext => ({ menu: p.menu, formats: p.formats, style: p.style, scenes: p.scenes, source: p.source });
const ask = (e: ProjectEditor, model: ScriptedModel, request: string) =>
  askForChange(model, ctxOf(e.project), request, (actions) => e.apply({ type: "batch", actions, author: "ai", source: { request } }));

const CHART_ROWS = [
  { label: "Mon", value: 120, shown: null },
  { label: "Tue", value: 95, shown: null },
];

describe("asking for a change", () => {
  it("adds a chart from the request's figures, lays every format out again and undoes in one step", async () => {
    const e = new ProjectEditor(browser, structuredClone(poster));
    const request = "Add a chart of visitors: Mon 120, Tue 95";
    const model = new ScriptedModel({ edit: [draft([act({ type: "add-line", line: line({ type: "chart", text: "Visitors", rows: CHART_ROWS }) })])] });
    const result = await ask(e, model, request);
    expect(result.changes).toEqual(['Added a chart "Visitors"']);
    expect(result.applied?.relaid.sort()).toEqual(["a4", "instagram-post"]);
    expect(e.project.menu.blockOrder).toContain("chart");
    expect(Object.values(e.project.scenes.a4!.nodes).some((n) => n.type === "chart")).toBe(true);
    // The request joins the sources; content written from it is the AI's in the history.
    expect(e.project.source.requests).toEqual([request]);
    expect(e.project.menu.history.at(-1)?.author).toBe("ai");
    // The model saw the content with its ids, and the request.
    expect(model.requests[0]!.user).toContain('"id": "headline"');
    expect(model.requests[0]!.user).toContain(request);
    await e.apply({ type: "undo" });
    expect(e.project.menu.blockOrder).not.toContain("chart");
    expect(e.canUndo).toBe(false);
  }, 120_000);

  it("sends invented figures back to the model and applies its fix", async () => {
    const e = new ProjectEditor(browser, structuredClone(poster));
    const invented = draft([act({ type: "add-line", line: line({ type: "chart", text: "Visitors", rows: [...CHART_ROWS, { label: "Wed", value: 130, shown: null }] }) })]);
    const fixed = draft([act({ type: "add-line", line: line({ type: "chart", text: "Visitors", rows: CHART_ROWS }) })]);
    const model = new ScriptedModel({ edit: [invented, fixed] });
    const result = await ask(e, model, "Add a chart of visitors: Mon 120, Tue 95");
    expect(result.attempts[0]!.errors.join(" ")).toMatch(/130 is not in/);
    expect(model.requests[1]!.user).toContain("could not be applied");
    expect(result.applied).toBeDefined();
    expect((e.project.menu.blocks.chart as { rows: unknown[] }).rows).toHaveLength(2);
  }, 120_000);

  it("refuses new words unless the owner asked for them, and marks them when asked", () => {
    const ctx = ctxOf(poster);
    const change = (rewrite: boolean) => draft([act({ type: "change-line", target: "headline", line: line({ type: "headline", text: "Fresh hours, same friendly faces" }) })], { rewrite });
    const plain = "Change the headline";
    const copied = checkEdit(change(false), ctx, plain, source(plain));
    expect(copied.errors[0]).toMatch(/not in the owner's text/);
    // Saying rewrite is not enough: the owner has to have asked for words.
    expect(checkEdit(change(true), ctx, plain, source(plain)).errors).toHaveLength(1);
    const catchy = "Make the headline catchier";
    const written = checkEdit(change(true), ctx, catchy, source(catchy + " New opening hours"));
    expect(written.errors).toEqual([]);
    expect(written.written).toEqual(["the headline"]);
    // Written words never bring a figure with them.
    const figure = draft([act({ type: "change-line", target: "headline", line: line({ type: "headline", text: "Open 7 days, 24 hours" }) })], { rewrite: true });
    expect(checkEdit(figure, ctx, catchy, source(catchy)).errors[0]).toMatch(/figures that nobody gave \(7, 24\)/);
  });

  it("keeps a call to action's link when only its words change, and checks ids, prices and diet marks", async () => {
    const shop = await makeProject(menu, ["a4"]);
    const ctx = ctxOf(shop);
    const request = "Add Rasmalai to desserts at 120, and mark it veg";
    const ok = checkEdit(
      draft([act({ type: "add-item", section: "desserts", text: "Rasmalai", prices: [{ label: null, amount: 120 }] }), act({ type: "set-diet", target: "rasmalai", diet: "veg" })]),
      ctx,
      request,
      source(request),
    );
    expect(ok.errors).toEqual([]);
    expect(ok.actions.map((a) => a.type)).toEqual(["add-dish", "set-diet"]);
    expect(describeChanges(ok.actions, shop.menu, ok.menu)).toEqual(['Added "Rasmalai"', 'Marked "Rasmalai" veg']);
    // Marking it as it already is changes nothing, and is not reported.
    const same = checkEdit(draft([act({ type: "set-diet", target: "kulfi", diet: "veg" })]), ctx, "mark kulfi veg", source("mark kulfi veg"));
    expect([same.actions, same.unchanged]).toEqual([[], 1]);
    const bad = checkEdit(
      draft([
        act({ type: "add-item", section: "puddings", text: "Kulfi", prices: [{ label: null, amount: 150 }] }),
        act({ type: "set-diet", target: "samosa-chaat", diet: "egg" }),
        act({ type: "set-layout", format: "a4", layout: null }),
      ]),
      ctx,
      "Add Kulfi at 120",
      source("Add Kulfi at 120"),
    );
    expect(bad.errors.join("\n")).toMatch(/price for "Kulfi" 150 is not in/i);
    expect(bad.errors.join("\n")).toMatch(/diet mark only when the owner gives it/);
    expect(bad.errors.join("\n")).toMatch(/set-layout needs layout/);
  }, 60_000);

  it("sets an icon only when the owner asks about icons", () => {
    const ctx = ctxOf(poster);
    const phone = draft([act({ type: "set-icon", target: "emergency", icon: "phone" })]);
    const asked = "Put a phone icon on the emergency line";
    expect(checkEdit(phone, ctx, asked, source(asked)).actions).toEqual([{ type: "set-block-icon", block: "emergency", icon: "phone" }]);
    const hide = checkEdit(draft([act({ type: "set-icon", target: "when", icon: "none" })]), ctx, "No icon on the date", source(""));
    expect(hide.actions).toEqual([{ type: "set-block-icon", block: "when", icon: "none" }]);
    // Not asked: the icons stay as they are.
    const unasked = checkEdit(phone, ctx, "Make the headline bigger", source(""));
    expect(unasked.actions).toEqual([]);
    expect(unasked.kept).toContain("Kept the icons");
  });

  it("sets ornaments by name, and sends an unknown one back", () => {
    const ctx = ctxOf(poster);
    const ok = checkEdit(draft([act({ type: "set-ornaments", ornament: "Frame", divider: "automatic" })]), ctx, "Put a frame around it", source(""));
    expect(ok.actions).toEqual([{ type: "set-decor", page: "frame", divider: null }]);
    expect(describeChanges(ok.actions, ctx.menu)).toEqual(["Put a frame around the page and gave the dividers the style's own look"]);
    const bad = checkEdit(draft([act({ type: "set-ornaments", ornament: "balloons" })]), ctx, "Add balloons", source(""));
    expect(bad.errors[0]).toMatch(/no page ornament "balloons"/);
  });

  it("answers in words when nothing can be done, and changes nothing", async () => {
    const e = new ProjectEditor(browser, structuredClone(poster));
    const model = new ScriptedModel({ edit: [draft([], { reply: "Add the photo from the photo panel." })] });
    const result = await ask(e, model, "put a photo of our shop in");
    expect(result.applied).toBeUndefined();
    expect(result.reply).toBe("Add the photo from the photo panel.");
    expect(e.canUndo).toBe(false);
  });

  it("applies nothing of a batch when one action is refused, and passes the reason back", async () => {
    const e = new ProjectEditor(browser, structuredClone(poster));
    const before = structuredClone(e.project);
    // A menu prints sections: the poster's lines would have to go first.
    const refused = draft([act({ type: "set-colours", accent: "#1E3A8A" }), act({ type: "set-kind", kind: "menu" })]);
    const answered = draft([], { reply: "A menu needs dishes with prices; this poster has none." });
    const model = new ScriptedModel({ edit: [refused, answered] });
    const result = await ask(e, model, "make it a menu with dark blue");
    expect(result.attempts[0]!.errors[0]).toMatch(/set-kind: A menu prints sections/);
    expect(result.reply).toMatch(/A menu needs/);
    expect(e.project.menu).toEqual(before.menu);
    expect(e.canUndo).toBe(false);

    // Refused by the editor, not the check: the layout fits no format of this content.
    const batch: BatchAction = { type: "batch", actions: [{ type: "set-colours", accent: "#1E3A8A" }, { type: "add-format", format: "a4" }], author: "ai" };
    await expect(e.apply(batch)).rejects.toThrow(/already/);
    expect(e.project.scenes.a4!.style.overrides).toEqual(before.scenes.a4!.style.overrides);
    expect(e.canUndo).toBe(false);
  }, 120_000);

  it("makes several changes to content and look as one undo step", async () => {
    const e = new ProjectEditor(browser, structuredClone(poster));
    const request = "Make it an event poster, remove the Sunday line, add a story and use dark blue";
    const model = new ScriptedModel({
      edit: [
        draft([
          act({ type: "set-kind", kind: "event" }),
          act({ type: "remove-line", target: "sunday" }),
          act({ type: "add-format", format: "instagram-story" }),
          act({ type: "set-colours", accent: "#1e3a8a" }),
        ]),
      ],
    });
    const result = await ask(e, model, request);
    expect(result.changes).toEqual(["Made it an event poster", 'Removed "Sunday: 9 am to 2 pm"', "Added the Story", "Changed the colours"]);
    expect(e.project.menu.kind).toBe("event");
    expect(e.project.formats).toContain("instagram-story");
    for (const f of e.project.formats) expect(e.project.scenes[f]!.style.overrides.accent).toBe("#1E3A8A");
    await e.apply({ type: "undo" });
    expect(e.project.menu.kind).toBe("announcement");
    expect(e.project.menu.blockOrder).toContain("sunday");
    expect(e.project.formats).toEqual(["a4", "instagram-post"]);
    expect(e.project.scenes.a4!.style.overrides.accent).toBeUndefined();
    expect(e.canUndo).toBe(false);
  }, 180_000);
});

const SOLAR: SearchResult[] = [
  {
    title: "Year-wise solar capacity",
    url: "https://mnre.gov.in/solar-progress/",
    content: "Cumulative solar capacity (GW): 2021: 49.3, 2022: 63.3, 2023: 73.3, 2024: 97.9.",
  },
  { title: "Solar in India", url: "https://www.iea.org/india-solar", content: "Solar grew fastest of all sources." },
];
const searchWith = (pages: SearchResult[] | Error): SearchTool & { queries: string[] } => {
  const queries: string[] = [];
  return {
    name: "fake",
    queries,
    search: async (q) => {
      queries.push(q);
      if (pages instanceof Error) throw pages;
      return pages;
    },
  };
};
const SOLAR_ROWS = [
  { label: "2021", value: 49.3, shown: null },
  { label: "2022", value: 63.3, shown: null },
  { label: "2023", value: 73.3, shown: null },
  { label: "2024", value: 97.9, shown: null },
];
const solarChart = (rows = SOLAR_ROWS) =>
  draft([
    act({ type: "add-line", line: line({ type: "chart", text: "Solar capacity (GW)", rows }) }),
    act({ type: "add-line", line: line({ type: "fine-print", text: "Source: mnre.gov.in" }) }),
  ]);

describe("asking for public facts", () => {
  const askSearching = (e: ProjectEditor, model: ScriptedModel, request: string, search?: SearchTool) =>
    askForChange(model, ctxOf(e.project), request, (actions, pages) => e.apply({ type: "batch", actions, author: "ai", source: { request, pages } }), search ? { search } : {});

  it("looks them up, makes the change from the pages, credits them and keeps them as sources", async () => {
    const e = new ProjectEditor(browser, structuredClone(poster));
    const search = searchWith(SOLAR);
    const model = new ScriptedModel({ edit: [draft([], { research: ["India solar installed capacity by year 2024"] }), solarChart()] });
    const result = await askSearching(e, model, "Add a chart of India's solar capacity by year", search);
    expect(search.queries).toEqual(["India solar installed capacity by year 2024"]);
    // The second round sees the pages, and is told to take figures from them and credit them.
    expect(model.requests[1]!.user).toContain("<found_pages>");
    expect(model.requests[1]!.user).toContain("2023: 73.3");
    expect(result.changes).toEqual(['Added a chart "Solar capacity (GW)"', 'Added fine print "Source: mnre.gov.in"']);
    expect(result.searched).toEqual(["India solar installed capacity by year 2024"]);
    // Only the credited page is kept; the next change can use its figures too.
    expect(result.found?.map((p) => p.url)).toEqual(["https://mnre.gov.in/solar-progress/"]);
    expect(e.project.source.pages.map((p) => p.url)).toEqual(["https://mnre.gov.in/solar-progress/"]);
    expect(result.notes[0]).toMatch(/web search \(mnre\.gov\.in\); check them/);
    // One step: undo takes the chart away; the pages stay known.
    await e.apply({ type: "undo" });
    expect(e.project.menu.blockOrder).not.toContain("chart");
  }, 120_000);

  it("sends back a figure that is not on any page", async () => {
    const e = new ProjectEditor(browser, structuredClone(poster));
    const wrong = solarChart([...SOLAR_ROWS.slice(0, 3), { label: "2024", value: 100, shown: null }]);
    const model = new ScriptedModel({ edit: [draft([], { research: ["India solar capacity by year"] }), wrong, solarChart()] });
    const result = await askSearching(e, model, "Add a chart of India's solar capacity by year", searchWith(SOLAR));
    expect(result.attempts[1]!.errors.join(" ")).toMatch(/100 is not in/);
    expect(result.applied).toBeDefined();
  }, 120_000);

  it("makes the rest of the change and asks for the figures when the search finds nothing", async () => {
    const e = new ProjectEditor(browser, structuredClone(poster));
    const model = new ScriptedModel({
      edit: [
        draft([], { research: ["India solar capacity by year"] }),
        draft([act({ type: "set-colours", accent: "#14532D" })], { asks: ["solar chart", "dark green"], reply: "The search found no figures; give the yearly capacity and I will chart it." }),
      ],
    });
    const result = await askSearching(e, model, "Add a chart of India's solar capacity by year and use dark green", searchWith(new SearchError("Web search is over its limit for now", 429)));
    expect(model.requests[1]!.user).toMatch(/found nothing usable \(Web search is over its limit/);
    expect(result.changes).toEqual(["Changed the colours"]);
    expect(result.reply).toMatch(/give the yearly capacity/);
    expect(result.notes).toEqual([]);
    expect(e.project.source.pages).toEqual([]);
  }, 120_000);

  it("keeps the owner's lines when facts are added: nothing removed or rewritten unasked", () => {
    const ctx = ctxOf(poster);
    const request = "Add a chart of India's solar power capacity by year";
    const takeover = draft([
      act({ type: "change-line", target: "headline", line: line({ type: "headline", text: "India's solar power capacity by year" }) }),
      act({ type: "remove-line", target: "sunday" }),
      act({ type: "set-business-name", text: "Solar" }),
      act({ type: "add-line", line: line({ type: "chart", text: "Solar capacity", rows: [{ label: "2021", value: 49.3, shown: null }, { label: "2022", value: 63.3, shown: null }] }) }),
    ]);
    const { errors, actions, kept } = checkEdit(
      draft([...takeover.actions, act({ type: "set-kind", kind: "chart" }), act({ type: "change-line", target: "emergency", line: line({ type: "fine-print", text: "Source: mnre.gov.in" }) })]),
      ctx,
      request,
      source(request + " 2021: 49.3, 2022: 63.3 Source: mnre.gov.in"),
    );
    // Not sent back: left out, and the owner is told what was kept.
    expect(errors).toEqual([]);
    expect(kept).toEqual(['Kept "New opening hours" as it was', 'Kept "Sunday: 9 am to 2 pm"', "Kept the business name", "Kept it an announcement"]);
    // A credit written over the owner's line goes after it instead.
    expect(actions.map((x) => x.type)).toEqual(["add-block", "add-block"]);
    expect(actions[1]).toMatchObject({ after: "emergency", block: { role: "fine-print", text: "Source: mnre.gov.in" } });
    // Asked for, the same changes pass.
    const asked = "Replace the Sunday line, and change the headline to: India's solar power capacity by year";
    expect(checkEdit(draft(takeover.actions.slice(0, 2)), ctx, asked, source(asked)).errors).toEqual([]);
  });

  it("keeps added figures together, puts the credit last, and labels bars by what they measure", () => {
    const ctx = ctxOf(poster);
    const request = "Show the top states by solar capacity as stats";
    const stat = (value: string, text: string, after: string | null = null) => act({ type: "add-line", after, line: line({ type: "stat", value, text }) });
    const { actions, errors } = checkEdit(
      draft([stat("42,166 MW", "Rajasthan", "start"), act({ type: "add-line", line: line({ type: "fine-print", text: "Source: factodata.com" }) }), stat("32,302 MW", "Gujarat", "when"), stat("20,276 MW", "Maharashtra")]),
      ctx,
      request,
      source(request + " Rajasthan 42,166 MW Gujarat 32,302 MW Maharashtra 20,276 MW Source: factodata.com"),
    );
    expect(errors).toEqual([]);
    expect(actions.map((x) => (x.type === "add-block" ? [x.block.type, x.after ?? "end"] : x.type))).toEqual([
      ["stat", "headline"],
      ["stat", "stat"],
      ["stat", "stat-2"],
      ["text", "end"],
    ]);
    const bars = draft([act({ type: "add-line", line: line({ type: "chart", text: "Solar", rows: [{ label: "2.82 GW", value: 2.82, shown: null }, { label: "175 GW", value: 175, shown: null }] }) })]);
    expect(checkEdit(bars, ctx, request, source("Solar from 2.82 GW to 175 GW")).errors[0]).toMatch(/label "2.82 GW" is its figure/);
  });

  it("points out figures taken from pages saved earlier, without searching again", async () => {
    const saved = structuredClone(poster);
    saved.source.pages = [{ title: SOLAR[0]!.title, url: SOLAR[0]!.url, content: SOLAR[0]!.content }];
    const e = new ProjectEditor(browser, saved);
    const search = searchWith(SOLAR);
    const model = new ScriptedModel({ edit: [draft([act({ type: "add-line", line: line({ type: "stat", value: "97.9 GW", text: "Cumulative solar capacity, 2024" }) })])] });
    const result = await askSearching(e, model, "Add the 2024 solar figure as a stat", search);
    expect(result.attempts.flatMap((a) => a.errors)).toEqual([]);
    expect(search.queries).toEqual([]);
    expect(result.notes).toEqual(["The new figures come from mnre.gov.in; check them before you publish"]);
  }, 120_000);

  it("adds a figure written over the owner's line after it instead, and never adds a credit alone", () => {
    const ctx = ctxOf(poster);
    const request = "Show the top states by solar capacity as stats";
    const src = source(request + " Rajasthan 42,166 MW Source: factodata.com");
    const over = draft([
      act({ type: "change-line", target: "weekdays", line: line({ type: "stat", value: "42,166 MW", text: "Rajasthan" }) }),
      act({ type: "add-line", line: line({ type: "fine-print", text: "Source: factodata.com" }) }),
    ]);
    const { actions } = checkEdit(over, ctx, request, src);
    expect(actions.map((x) => (x.type === "add-block" ? [x.block.type, x.after ?? "end"] : x.type))).toEqual([["stat", "weekdays"], ["text", "end"]]);
    const creditOnly = draft([act({ type: "change-line", target: "headline", line: line({ type: "headline", text: "Rajasthan" }) }), act({ type: "add-line", line: line({ type: "fine-print", text: "Source: factodata.com" }) })]);
    expect(checkEdit(creditOnly, ctx, request, src).actions).toEqual([]);
  });

  it("searches for the latest figures when asked, even when the model thinks the saved ones will do", async () => {
    const e = new ProjectEditor(browser, structuredClone(poster));
    const search = searchWith(SOLAR);
    const model = new ScriptedModel({ edit: [draft([], { reply: "It is already up to date." }), draft([], { research: ["India solar capacity by year latest"] }), solarChart()] });
    const result = await askSearching(e, model, "Bring the solar figures up to date from the web", search);
    expect(search.queries).toEqual(["India solar capacity by year latest"]);
    expect(model.requests[1]!.user).toContain("The owner asks for the latest figures");
    expect(result.changes[0]).toBe('Added a chart "Solar capacity (GW)"');
  }, 120_000);

  it("does not search without a search tool, and says so to the model", async () => {
    const e = new ProjectEditor(browser, structuredClone(poster));
    const model = new ScriptedModel({ edit: [draft([], { research: ["ignored"], reply: "Give the yearly figures and I will chart them." })] });
    const result = await askSearching(e, model, "Add a chart of India's solar capacity by year");
    expect(model.requests).toHaveLength(1);
    expect(model.requests[0]!.user).toContain("Web search is not available");
    expect(result.reply).toMatch(/Give the yearly figures/);
  });
});

describe("asking about the selection", () => {
  const nodeFor = (scene: Scene, path: string) => Object.entries(scene.nodes).find(([, n]) => "bind" in n && typeof n.bind === "string" && n.bind.startsWith(path))?.[0];

  it("names what a selected element shows, and offers changes for it", async () => {
    const scene = poster.scenes.a4!;
    const headline = nodeFor(scene, "content:/blocks/headline")!;
    const parts = focusOf(scene, poster.menu, headline);
    expect(parts).toEqual([{ part: "block", id: "headline" }]);
    expect(focusLabel(parts, poster.menu)).toBe('the headline "New opening hours"');
    expect(suggestionsFor(poster.menu, poster.formats, parts)).toEqual(["Make it shorter", "Make it catchier", "Translate it into Hindi"]);
    // A menu's dish list is its section; nothing selected gives suggestions for the whole design.
    const shop = await makeProject(menu, ["a4"]);
    const list = nodeFor(shop.scenes.a4!, "content:/sections/mains")!;
    const section = focusOf(shop.scenes.a4!, shop.menu, list);
    expect(focusLabel(section, shop.menu)).toBe("the Mains section");
    expect(suggestionsFor(shop.menu, shop.formats, section)[0]).toBe("Sort these dishes by price, lowest first");
    expect(suggestionsFor(poster.menu, poster.formats, [])).toContain("Add an Instagram story");
    expect(focusOf(scene, poster.menu, "no-such-node")).toEqual([]);
    // The owner's own figures are never offered an update from the web; credited ones are.
    const sales = await loadMenu(join(FIXTURES, "festive-sales", "menu.json"));
    const chartPart = [{ part: "block" as const, id: "sales" }];
    expect(suggestionsFor(sales, ["a4"], chartPart, { search: true })).not.toContain("Bring it up to date from the web");
    const credited = { ...sales, blocks: { ...sales.blocks, credit: { type: "text" as const, role: "fine-print" as const, text: "Source: mnre.gov.in" } }, blockOrder: [...sales.blockOrder, "credit"] };
    expect(suggestionsFor(credited, ["a4"], chartPart, { search: true })).toContain("Bring it up to date from the web");
  }, 60_000);

  it("lets 'it' mean the selection, and tells the model what is selected", async () => {
    const request = "Change it to: Closed on Sundays all day";
    const change = draft([act({ type: "change-line", target: "sunday", line: line({ type: "body", text: "Closed on Sundays all day" }) })]);
    // Not selected and not named: the owner's line stays.
    expect(checkEdit(change, ctxOf(poster), request, source(request)).kept).toEqual(['Kept "Sunday: 9 am to 2 pm" as it was']);
    const focused = { ...ctxOf(poster), focus: [{ part: "block" as const, id: "sunday" }], focusFormat: "a4" };
    expect(checkEdit(change, focused, request, source(request)).actions).toHaveLength(1);

    const e = new ProjectEditor(browser, structuredClone(poster));
    const model = new ScriptedModel({ edit: [change] });
    const result = await askForChange(model, { ...ctxOf(e.project), focus: focused.focus, focusFormat: "a4" }, request, (actions) => e.apply({ type: "batch", actions, author: "ai", source: { request } }));
    expect(model.requests[0]!.user).toContain('The owner has selected the line "Sunday: 9 am to 2 pm" on the A4 poster (block id sunday)');
    expect(result.changes).toEqual(['Changed "Sunday: 9 am to 2 pm"']);
    expect((e.project.menu.blocks.sunday as { text: string }).text).toBe("Closed on Sundays all day");
  }, 120_000);

  it("never charts figures in different units, and a stat poster whose stats became a chart is a chart poster", async () => {
    const exams = await makeProject(await loadMenu(join(FIXTURES, "exam-results", "menu.json")), ["a4"]);
    const stats = exams.menu.blockOrder.filter((id) => exams.menu.blocks[id]!.type === "stat");
    const focus = stats.map((id) => ({ part: "block" as const, id }));
    // 412 students beside a 98.6% pass rate: no chart is offered.
    expect(suggestionsFor(exams.menu, exams.formats, focus)).not.toContain("Replace these figures with one chart");
    const request = "Replace these figures with one chart";
    const rows = stats.map((id) => { const b = exams.menu.blocks[id] as { value: string; text: string }; return { label: b.text, value: Number(b.value.replace(/[^\d.]/g, "")), shown: b.value }; });
    const chart = draft([...stats.map((id) => act({ type: "remove-line", target: id })), act({ type: "add-line", line: line({ type: "chart", text: "Results", rows }) })]);
    const ctx = { ...ctxOf(exams), focus };
    expect(checkEdit(chart, ctx, request, source(request + " Results 412 Students appeared 98.6% Passed 12 District toppers")).errors.join(" ")).toMatch(/mixes "412" and "98.6%"/);
    // Figures in one unit chart fine, and the kind follows.
    const same = draft([...stats.map((id) => act({ type: "remove-line", target: id })), act({ type: "add-line", line: line({ type: "chart", text: "Results", rows: [{ label: "Students appeared", value: 412, shown: null }, { label: "District toppers", value: 12, shown: null }] }) })]);
    const ok = checkEdit(same, ctx, request, source(request + " Results 412 Students appeared 98.6% Passed 12 District toppers"));
    expect(ok.errors).toEqual([]);
    expect(ok.actions.at(-1)).toEqual({ type: "set-kind", kind: "chart" });
  }, 60_000);

  it("updates a chart from one page, in one kind of year, and its credit follows", async () => {
    const e = new ProjectEditor(browser, structuredClone(poster));
    const rows = [{ label: "2023", value: 72, shown: null }, { label: "2024", value: 97.9, shown: null }];
    await e.apply({ type: "batch", author: "ai", source: { request: "Add a solar chart", pages: [{ title: "Old", url: "https://old.example/solar", content: "2023 72 GW 2024 97.9 GW" }] }, actions: [
      { type: "add-block", block: { type: "chart", text: "Solar capacity", rows: rows.map(({ label, value }) => ({ label, value })) } },
      { type: "add-block", block: { type: "text", role: "fine-print", text: "Source: old.example" } },
    ] });
    const idOf = (test: (b: Block) => boolean) => e.project.menu.blockOrder.find((id) => test(e.project.menu.blocks[id]!))!;
    const solar = idOf((b) => b.type === "chart");
    const creditId = idOf((b) => b.type === "text" && b.text.startsWith("Source:"));
    const pages = [
      { title: "New", url: "https://new.example/a", content: "Solar capacity 2025 129.9 GW, FY 2025-26 140 GW" },
      { title: "Other", url: "https://other.example/b", content: "2026 150 GW" },
    ];
    const ctx = { ...ctxOf(e.project), source: { ...e.project.source, pages: [...e.project.source.pages, ...pages] }, focus: [{ part: "block" as const, id: solar }] };
    const request = "Bring it up to date from the web";
    const src = source([request, "Solar capacity 2023 72 2024 97.9 Source: old.example new.example", ...pages.map((p) => p.content)].join(" "));
    const chart = (extra: typeof rows) => act({ type: "change-line", target: solar, line: line({ type: "chart", text: "Solar capacity", rows: [...rows, ...extra] }) });
    const credit = act({ type: "change-line", target: creditId, line: line({ type: "fine-print", text: "Source: new.example" }) });
    // A financial year beside calendar years, and new bars from two pages, are sent back.
    expect(checkEdit(draft([chart([{ label: "FY 2025-26", value: 140, shown: null }])]), ctx, request, src).errors.join(" ")).toMatch(/mixes calendar years \("2023"\) and financial years \("FY 2025-26"\)/);
    expect(checkEdit(draft([chart([{ label: "2025", value: 129.9, shown: null }, { label: "2026", value: 150, shown: null }])]), ctx, request, src).errors.join(" ")).toMatch(/takes its bars from different pages/);
    // One more year from one page passes, and the credit line, though not asked about, names it.
    const ok = checkEdit(draft([chart([{ label: "2025", value: 129.9, shown: null }]), credit]), ctx, request, src);
    expect(ok.errors).toEqual([]);
    expect(ok.kept).toEqual([]);
    expect(ok.actions.map((x) => x.type)).toEqual(["set-block", "set-block"]);
  }, 60_000);
});
