import { describe, expect, it } from "vitest";
import { parseBrief } from "../src/brief/parser";
import type { BriefDraft } from "../src/brief/schema";
import { gather, TavilySearch, type SearchResult, type SearchTool } from "../src/brief/search";
import { ScriptedModel } from "../src/llm/model";
import { draft } from "./briefs";

const block = (type: BriefDraft["blocks"][number]["type"], text: string, extra: Partial<BriefDraft["blocks"][number]> = {}) => ({
  type,
  text,
  url: null,
  date: null,
  value: null,
  rows: [],
  items: [],
  head: [],
  cells: [],
  ...extra,
});

const ASK = "Make an infographic on renewable energy in India";

const PAGES: SearchResult[] = [
  {
    title: "Physical progress in renewable energy",
    url: "https://mnre.gov.in/physical-progress/",
    content: "Installed capacity as of 31.03.2025 (GW): Solar Power 105.65, Wind Power 50.04, Large Hydro 46.97, Bio-Power 11.58, Small Hydro 5.10. Total 220.10 GW.",
    published: "2025-04-10",
  },
  { title: "India's energy transition", url: "https://www.iea.org/countries/india", content: "Renewables met a growing share of demand in 2024." },
];

/** A search tool that answers every query with the same pages, and records the queries. */
const fakeSearch = (pages = PAGES): SearchTool & { queries: string[] } => {
  const queries: string[] = [];
  return {
    name: "fake",
    queries,
    search: async (q) => {
      queries.push(q);
      return pages;
    },
  };
};

/** What the model writes before it has the facts: the kind, the headline, and what to search for. */
const asking = draft({
  kind: "chart",
  businessName: null,
  sections: [],
  notes: [],
  tone: [],
  formats: [],
  style: null,
  blocks: [block("headline", "Renewable energy in India")],
  research: ["India renewable energy installed capacity by source 2025"],
  questions: [{ topic: "details", question: "Which figures should the chart show?" }],
});

/** And after: the figures from the source, and the credit line. */
const chart = (solar = 105.65) =>
  draft({
    ...asking,
    research: [],
    questions: [],
    blocks: [
      block("headline", "Renewable energy in India"),
      block("chart", "Installed capacity (GW)", {
        rows: [
          { label: "Solar Power", value: solar, shown: null },
          { label: "Wind Power", value: 50.04, shown: null },
          { label: "Large Hydro", value: 46.97, shown: null },
          { label: "Bio-Power", value: 11.58, shown: null },
        ],
      }),
      block("fine-print", "Source: mnre.gov.in"),
    ],
  });

describe("facts the owner asks for but does not give", () => {
  it("looks them up instead of asking, and credits the source", async () => {
    const search = fakeSearch();
    const model = new ScriptedModel({ brief: [asking, chart()] });
    const result = await parseBrief(model, ASK, { search });
    expect(search.queries).toEqual(["India renewable energy installed capacity by source 2025"]);
    expect(result.searched).toEqual(search.queries);
    const brief = result.brief!;
    expect(brief.menu.kind).toBe("chart");
    expect(brief.questions).toEqual([]);
    const blocks = brief.menu.blockOrder.map((id) => brief.menu.blocks[id]!);
    expect(blocks.find((b) => b.type === "chart")).toMatchObject({ rows: expect.arrayContaining([expect.objectContaining({ label: "Solar Power", value: 105.65 })]) });
    expect(blocks.at(-1)).toMatchObject({ text: "Source: mnre.gov.in" });
    // Only the page the credit names; the other was searched but not used.
    expect(brief.sources).toEqual([expect.objectContaining({ title: "Physical progress in renewable energy", url: "https://mnre.gov.in/physical-progress/" })]);
    // The passages stay with the brief, so a later change can be checked against them.
    expect(brief.sources![0]!.content).toMatch(/\d/);
    expect(brief.assumptions.join(" ")).toMatch(/web search \(mnre\.gov\.in\)/);
    // The second reading sees the sources; the first did not.
    expect(model.requests[0]!.user).not.toContain("<sources>");
    expect(model.requests[1]!.user).toContain("Solar Power 105.65");
  });

  it("still refuses a figure that is in neither the request nor the sources", async () => {
    const model = new ScriptedModel({ brief: [asking, chart(110), chart()] });
    const result = await parseBrief(model, ASK, { search: fakeSearch() });
    expect(result.attempts[1]!.errors.join(" ")).toMatch(/110/);
    expect(result.brief).toBeDefined();
  });

  it("asks, as before, when no search is set up", async () => {
    const model = new ScriptedModel({ brief: [{ ...asking, kind: "announcement" as const }] });
    const result = await parseBrief(model, ASK);
    expect(model.requests).toHaveLength(1);
    expect(result.searched).toBeUndefined();
  });

  it("says so when the search finds nothing", async () => {
    const model = new ScriptedModel({ brief: [{ ...asking, kind: "announcement" as const }, { ...asking, kind: "announcement" as const }] });
    const result = await parseBrief(model, ASK, { search: fakeSearch([]) });
    expect(result.brief?.assumptions.join(" ")).toMatch(/found nothing/);
  });

  it("never searches the owner's own facts: a menu with prices is read as it is", async () => {
    const search = fakeSearch();
    const model = new ScriptedModel({ brief: [draft()] });
    await parseBrief(model, "Corner Cafe\nCoffee\nEspresso 140", { search });
    expect(search.queries).toEqual([]);
  });
});

describe("Tavily", () => {
  it("asks for the passages that answer the query, with its key, and keeps each page once", async () => {
    let sent: { url: string; headers: Record<string, string>; body: Record<string, unknown> } | undefined;
    const tool = new TavilySearch("tvly-test", async (url, init) => {
      sent = { url, headers: init.headers, body: JSON.parse(init.body) };
      return Response.json({ results: [{ title: "MNRE", url: "https://mnre.gov.in/a", content: "Solar 105.65 GW", published_date: "2025-04-10" }, { title: "No content", url: "https://x.example" }] });
    });
    const found = await gather(tool, ["india solar capacity", "india solar capacity 2025"]);
    expect(sent?.url).toBe("https://api.tavily.com/search");
    expect(sent?.headers.authorization).toBe("Bearer tvly-test");
    expect(sent?.body).toMatchObject({ query: "india solar capacity 2025", search_depth: "advanced", max_results: 5 });
    expect(found).toEqual([{ title: "MNRE", url: "https://mnre.gov.in/a", content: "Solar 105.65 GW", published: "2025-04-10" }]);
  });

  it("says what is wrong with the key or the limit", async () => {
    await expect(new TavilySearch("bad", async () => new Response("", { status: 401 })).search("x")).rejects.toThrow(/TAVILY_API_KEY/);
    await expect(new TavilySearch("k", async () => new Response("", { status: 432 })).search("x")).rejects.toThrow(/limit/);
  });
});

describe("a poster with no business named", () => {
  it("prints no placeholder title, until the owner names one", async () => {
    const { toBrief } = await import("../src/brief/parser");
    const { contentOps } = await import("../src/project/project");
    const { defaultPlan } = await import("../src/compose/auto");
    const { buildScene } = await import("../src/compose/compositions");
    const { getStyle } = await import("../src/styles");
    const brief = toBrief(chart());
    if (!brief.ok) throw new Error(brief.errors.join("; "));
    const menu = brief.value.menu;
    expect(menu.titleUnset).toBe(true);
    const binds = (m: typeof menu) => Object.values(buildScene({ menu: m, format: "a4", style: getStyle("street-bold"), plan: defaultPlan(m, "a4", "street-bold") }).nodes).map((n) => ("bind" in n ? n.bind : undefined));
    expect(binds(menu)).not.toContain("content:/title");
    // A list keeps its placeholder title: "Our menu" prints.
    const list = toBrief(draft({ businessName: null }));
    expect(list.ok && list.value.menu.titleUnset).toBeFalsy();
    // Naming the business makes the title real.
    const ops = contentOps(menu, { type: "set-title", title: "Green Power Trust" });
    expect(ops).toContainEqual({ op: "remove", path: "/titleUnset" });
  });
});
