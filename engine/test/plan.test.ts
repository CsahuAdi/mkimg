import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { balanceColumns } from "../src/compose/auto";
import { checkPlan, type LayoutPlan } from "../src/compose/compositions";
import { summarizeSections } from "../src/compose/content";
import { launchBrowser } from "../src/export/export";
import { ScriptedModel } from "../src/llm/model";
import { composeFromBrief } from "../src/pipeline";
import { describeIssues, planRequest, planScene } from "../src/plan/planner";
import { Scene } from "../src/schema";
import { brief } from "./briefs";

let browser: Browser;
beforeAll(async () => {
  browser = await launchBrowser();
}, 60_000);
afterAll(async () => {
  await browser?.close();
});

const plan = (over: Partial<LayoutPlan> = {}): LayoutPlan => ({
  composition: "masthead-columns",
  columns: [["coffee"], ["bakes"]],
  hero: "none",
  listVariant: "dotted-leader",
  qr: false,
  rationale: "Two short sections side by side.",
  ...over,
});

describe("checkPlan", () => {
  const b = brief();

  it("accepts a plan that shows every section", () => {
    expect(checkPlan(b.menu, "a4-menu", "editorial-warm", plan())).toEqual([]);
  });

  it("names what is wrong, in terms the planner can fix", () => {
    const errors = checkPlan(b.menu, "a4-menu", "editorial-warm", plan({ columns: [["coffee"], ["drinks"]], qr: true }));
    expect(errors.join("\n")).toMatch(/Unknown section "drinks"; the sections are: coffee, bakes/);
    expect(errors.join("\n")).toMatch(/must show every section; missing: bakes/);
    expect(errors.join("\n")).toMatch(/no menu URL/);
  });

  it("rejects a composition from another style or format", () => {
    expect(checkPlan(b.menu, "instagram-story", "editorial-warm", plan()).join()).toMatch(/not available for instagram-story/);
  });
});

describe("balanceColumns", () => {
  it("keeps the menu's order and balances lines", () => {
    const b = brief();
    b.menu.sections.bakes!.order.push(...["a", "b", "c", "d"].map((id) => {
      b.menu.items[id] = { name: id, prices: [{ amount: 10 }], available: true, tags: [], addons: [] };
      return id;
    }));
    const sections = summarizeSections(b.menu);
    expect(balanceColumns(sections, 2)).toEqual([["coffee"], ["bakes"]]);
    expect(balanceColumns(sections, 1)).toEqual([["coffee", "bakes"]]);
    expect(balanceColumns(sections, 5)).toHaveLength(2);
  });
});

describe("planScene", () => {
  it("builds and fits the model's plan when it is valid", { timeout: 60_000 }, async () => {
    const model = new ScriptedModel({ plan: [plan()] });
    const result = await planScene({ model, browser, brief: brief(), format: "a4-menu" });
    expect(result.firstPassValid).toBe(true);
    expect(result.firstPassClean).toBe(true);
    expect(result.usedFallback).toBe(false);
    expect(result.issues).toEqual([]);
    expect(Scene.safeParse(result.scene).success).toBe(true);
    expect(result.scene!.nodes["list-coffee"]).toBeDefined();
    // The planner sees counts and widths, never the dishes themselves.
    expect(model.requests[0]!.user).not.toContain("Espresso");
    expect(model.requests[0]!.user).toContain('"id": "coffee"');
  });

  it("sends rule errors back and uses the corrected plan", { timeout: 60_000 }, async () => {
    const model = new ScriptedModel({ plan: [plan({ columns: [["coffee"]] }), plan()] });
    const result = await planScene({ model, browser, brief: brief(), format: "a4-menu" });
    expect(result.firstPassValid).toBe(false);
    expect(result.usedFallback).toBe(false);
    expect(result.attempts).toHaveLength(2);
    expect(model.requests[1]!.user).toMatch(/missing: bakes/);
    expect(model.requests[1]!.user).toContain("<previous_plan>");
    expect(result.scene).toBeDefined();
  });

  it("falls back to the rule-based planner when the model keeps failing", { timeout: 90_000 }, async () => {
    const bad = plan({ composition: "post-hero" });
    const model = new ScriptedModel({ plan: [bad, bad, new Error("overloaded")] });
    const result = await planScene({ model, browser, brief: brief(), format: "a4-menu" });
    expect(result.usedFallback).toBe(true);
    expect(result.attempts.filter((a) => a.source === "model")).toHaveLength(3);
    expect(result.scene).toBeDefined();
    expect(result.issues).toEqual([]);
  });

  it("feeds back layout problems by section, and tries again", { timeout: 90_000 }, async () => {
    // A long section crammed beside a big photo on an Instagram post overflows; one section alone fits.
    const b = brief();
    for (let i = 0; i < 14; i++) {
      const id = `extra-${i}`;
      b.menu.items[id] = { name: `Seasonal special number ${i}`, prices: [{ amount: 150 }], available: true, tags: [], addons: [] };
      b.menu.sections.coffee!.order.push(id);
    }
    const crammed = plan({ composition: "post-hero", columns: [["coffee", "bakes"]], hero: "large" });
    const light = plan({ composition: "post-hero", columns: [["bakes"]], hero: "large" });
    const model = new ScriptedModel({ plan: [crammed, light] });
    const result = await planScene({ model, browser, brief: b, format: "instagram-post", style: "street-bold" });
    expect(result.firstPassValid).toBe(true);
    expect(result.firstPassClean).toBe(false);
    expect(model.requests[1]!.user).toMatch(/does not fit|prices drop/);
    expect(result.plan).toEqual(light);
    expect(result.issues).toEqual([]);
  });

  it("plans with rules alone when there is no model", { timeout: 60_000 }, async () => {
    const result = await planScene({ browser, brief: brief(), format: "table-tent" });
    expect(result.usedFallback).toBe(true);
    expect(result.firstPassValid).toBe(false);
    expect(result.scene?.canvas.unit).toBe("mm");
  });

  it("does not count a missing price against the layout", { timeout: 60_000 }, async () => {
    const b = brief();
    b.menu.items.croissant!.prices = [];
    const result = await planScene({ model: new ScriptedModel({ plan: [plan()] }), browser, brief: b, format: "a4-menu" });
    expect(result.issues.map((i) => i.kind)).toEqual(["missing-price"]);
    expect(result.firstPassClean).toBe(true);
    expect(result.attempts).toHaveLength(1);
  });
});

describe("composeFromBrief", () => {
  it("stops for answers when the brief has no dishes", async () => {
    const b = brief();
    b.menu = { ...b.menu, sectionOrder: [], sections: {}, items: {} };
    expect((await composeFromBrief({ browser, brief: b })).status).toBe("needs-answers");
  });

  it("plans every format the owner asked for", { timeout: 90_000 }, async () => {
    const b = brief({ formats: ["a4-menu", "instagram-story"] });
    const result = await composeFromBrief({ browser, brief: b, planner: null });
    expect(result.scenes.map((s) => [s.format, Boolean(s.scene)])).toEqual([
      ["a4-menu", true],
      ["instagram-story", true],
    ]);
  });
});

describe("describeIssues", () => {
  it("names sections rather than node ids", () => {
    const scene = { nodes: { "list-coffee": { type: "item-list", bind: "/sections/coffee" } } } as unknown as Scene;
    const lines = describeIssues([{ kind: "price-wrapped", nodeId: "list-coffee", detail: "" }], scene);
    expect(lines).toEqual(["prices drop below dish names in section coffee: its column is too narrow"]);
  });

  it("is part of a request that carries no dish names", () => {
    expect(planRequest(brief(), "a4-menu", "editorial-warm")).not.toMatch(/Croissant|Brownie/);
  });
});


