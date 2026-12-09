import { describe, expect, it } from "vitest";
import { checkDraft, source } from "../src/brief/guards";
import { parseBrief, slug, toBrief } from "../src/brief/parser";
import type { BriefDraft } from "../src/brief/schema";
import { ScriptedModel } from "../src/llm/model";
import { dish, draft, INPUT } from "./briefs";

const withDish = (d: Partial<BriefDraft["sections"][number]["items"][number]>) => {
  const x = draft();
  x.sections[0]!.items[0] = { ...x.sections[0]!.items[0]!, ...d };
  return x;
};

describe("checkDraft", () => {
  const src = source(INPUT);

  it("passes a brief that copies the input", () => {
    expect(checkDraft(draft(), src)).toEqual([]);
  });

  it("rejects a price the input does not have", () => {
    const errors = checkDraft(withDish({ prices: [{ label: null, amount: 145 }] }), src);
    expect(errors.join()).toMatch(/Price 145 for "Espresso" is not in the input/);
  });

  it("rejects an invented or translated dish name", () => {
    expect(checkDraft(withDish({ name: "Double Espresso" }), src).join()).toMatch(/Item "Double Espresso".*\(double\)/);
  });

  it("rejects a description the input does not have", () => {
    const errors = checkDraft(withDish({ description: "A rich, velvety shot" }), src);
    expect(errors.join()).toMatch(/Description for "Espresso"/);
  });

  it("allows written descriptions only when the owner asks for them", () => {
    const written = { ...withDish({ description: "A rich, velvety shot" }), writeDescriptions: true };
    expect(checkDraft(written, src).join()).toMatch(/did not ask for descriptions/);
    expect(checkDraft(written, source(`${INPUT}\nPlease write short descriptions for each dish.`))).toEqual([]);
  });

  it("rejects diet marks the input does not give, even when the name suggests one", () => {
    const veg = source(INPUT.replace("Croissant", "Veg Puff"));
    const x = draft();
    x.sections[1]!.items[0] = { ...dish("Veg Puff", [{ label: null, amount: 150 }]), diet: "veg" };
    expect(checkDraft(x, veg).join()).toMatch(/"Veg Puff" has diet "veg" but the input marks no diets/);
    const marked = source(INPUT.replace("Croissant 150", "Veg Puff (V) 150"));
    expect(checkDraft(x, marked)).toEqual([]);
  });

  it("rejects an invented add-on price, URL and extra questions", () => {
    const x = draft({ menuUrl: "https://corner.example/menu", questions: [1, 2, 3].map((n) => ({ topic: "other" as const, question: `Q${n}?` })) });
    x.sections[1]!.items[1]!.addons = [{ name: "ice cream", amount: 70 }];
    const errors = checkDraft(x, src).join("\n");
    expect(errors).toMatch(/Add-on price 70/);
    expect(errors).toMatch(/URL "https:\/\/corner.example\/menu" is not/);
    expect(errors).toMatch(/at most two questions/);
  });

  it("reads words and numbers in any script", () => {
    const hindi = "गंगा भोजनालय\nथाली\nसाधारण थाली 120\nआलू पराठा ६०";
    const x = draft({ businessName: "गंगा भोजनालय", notes: [], tone: [], formats: [] });
    x.sections = [{ name: "थाली", items: [dish("साधारण थाली", [{ label: null, amount: 120 }]), dish("आलू पराठा", [{ label: null, amount: 60 }])] }];
    expect(checkDraft(x, source(hindi))).toEqual([]);
  });
});

describe("toBrief", () => {
  it("builds an ID-keyed menu with unique ASCII ids", () => {
    const x = draft();
    x.sections.push({ name: "Coffee", items: [dish("Espresso", [{ label: null, amount: 140 }])] });
    x.sections.push({ name: "थाली", items: [dish("आलू पराठा", [{ label: null, amount: 60 }])] });
    const result = toBrief(x);
    if (!result.ok) throw new Error(result.errors.join());
    const { menu } = result.value;
    expect(menu.sectionOrder).toEqual(["coffee", "bakes", "coffee-2", "section"]);
    expect(menu.sections["coffee-2"]!.order).toEqual(["espresso-2"]);
    expect(menu.sections.section!.order).toEqual(["dish"]);
    expect(menu.items["dish"]!.name).toBe("आलू पराठा");
    expect(menu.items["cold-brew"]!.available).toBe(false);
    expect(menu.items["cappuccino"]!.prices).toEqual([
      { label: "regular", amount: 190 },
      { label: "large", amount: 230 },
    ]);
    expect(menu.items["brownie"]!.addons).toEqual([{ name: "ice cream", amount: 60 }]);
    expect(menu.items["espresso"]!.desc).toBeUndefined();
  });

  it("prints dishes with no heading in a section without one", async () => {
    const x = draft();
    x.sections.push({ name: "Menu", items: [dish("Chaas", [{ label: null, amount: 40 }])] });
    const result = toBrief(x);
    if (!result.ok) throw new Error(result.errors.join());
    const { menu } = result.value;
    expect(menu.sections.menu).toMatchObject({ name: "Menu", untitled: true });
    expect(menu.sections.coffee!.untitled).toBeUndefined();
    const { defaultPlan } = await import("../src/compose/auto");
    const { buildScene } = await import("../src/compose/compositions");
    const { getStyle } = await import("../src/styles");
    const scene = buildScene({ menu, format: "a4-menu", style: getStyle("editorial-warm"), plan: defaultPlan(menu, "a4-menu", "editorial-warm") });
    expect(scene.nodes["list-menu"]).toMatchObject({ showHeading: false });
    expect(scene.nodes["list-coffee"]).not.toHaveProperty("showHeading");
  });

  it("fills defaults and says so", () => {
    const result = toBrief(draft({ businessName: null, formats: [], style: null, accentColor: "red" }));
    if (!result.ok) throw new Error(result.errors.join());
    const b = result.value;
    expect(b.menu.title).toBe("Our menu");
    expect(b.formats).toEqual(["a4-menu"]);
    expect(b.style).toBe("editorial-warm");
    expect(b.styleFromOwner).toBe(false);
    expect(b.accentColor).toBeUndefined();
    expect(b.assumptions).toHaveLength(3);
  });

  it("keeps a brief with no dishes only when it asks the owner", () => {
    expect(toBrief(draft({ sections: [] })).ok).toBe(false);
    const asked = toBrief(draft({ sections: [], questions: [{ topic: "dishes", question: "Which dishes and prices should the menu show?" }] }));
    expect(asked.ok && asked.value.questions).toHaveLength(1);
  });

  it("slugs to ASCII", () => {
    expect(slug("Café Crème & Co.")).toBe("cafe-creme-and-co");
    expect(slug("गंगा")).toBe("");
  });
});

describe("parseBrief", () => {
  it("sends the guard errors back and accepts the corrected brief", async () => {
    const wrong = withDish({ prices: [{ label: null, amount: 145 }] });
    const model = new ScriptedModel({ brief: [wrong, draft()] });
    const result = await parseBrief(model, INPUT);
    expect(result.brief?.menu.items.espresso!.prices).toEqual([{ amount: 140 }]);
    expect(result.attempts.map((a) => a.errors.length > 0)).toEqual([true, false]);
    expect(model.requests).toHaveLength(2);
    expect(model.requests[0]!.user).toContain("<owner_input>");
    expect(model.requests[1]!.user).toContain("Price 145");
    expect(model.requests[1]!.user).toContain("<previous_brief>");
    expect(model.requests[1]!.system).toBe(model.requests[0]!.system);
  });

  it("gives up after its retries, with no brief", async () => {
    const wrong = withDish({ prices: [{ label: null, amount: 145 }] });
    const result = await parseBrief(new ScriptedModel({ brief: [wrong, wrong, wrong] }), INPUT, { retries: 2 });
    expect(result.brief).toBeUndefined();
    expect(result.attempts).toHaveLength(3);
  });

  it("retries after a model error", async () => {
    const result = await parseBrief(new ScriptedModel({ brief: [new Error("overloaded"), draft()] }), INPUT);
    expect(result.brief).toBeDefined();
    expect(result.attempts[0]!.errors).toEqual(["overloaded"]);
  });
});

describe("asciiDigits", () => {
  it("reads decimal digits in other scripts", async () => {
    const { asciiDigits } = await import("../src/brief/guards");
    expect(asciiDigits("६० ٦٠ ৬০ 60 ௧௨")).toBe("60 60 60 60 12");
  });
});

describe("fatal model errors", () => {
  it("stops at once on missing credentials instead of retrying", async () => {
    const err = Object.assign(new Error("Could not resolve authentication method."), { name: "CredentialsError" });
    const model = new ScriptedModel({ brief: [err, draft()] });
    await expect(parseBrief(model, INPUT)).rejects.toThrow(/authentication method/);
    expect(model.requests).toHaveLength(1);
  });
});

describe("poster briefs", () => {
  const POSTER = `Need an insta post for our Diwali sale. Kala Kurti House
Flat 30% off, 1 to 5 November 2026
Cotton kurti 899
Visit us on MG Road or book at https://kala.example/diwali
Not valid on new arrivals`;
  const src = source(POSTER);
  const block = (type: BriefDraft["blocks"][number]["type"], text: string, extra: Partial<BriefDraft["blocks"][number]> = {}) => ({ type, text, url: null, date: null, ...extra });
  const posterDraft = (over: Partial<BriefDraft> = {}) =>
    draft({
      kind: "offer",
      businessName: "Kala Kurti House",
      formats: [],
      tone: [],
      notes: [],
      style: null,
      sections: [{ name: "Menu", items: [dish("Cotton kurti", [{ label: null, amount: 899 }])] }],
      blocks: [
        block("headline", "Diwali sale"),
        block("offer", "Flat 30% off"),
        block("when", "1 to 5 November 2026", { date: "2026-11-01" }),
        block("cta", "Visit us on MG Road", { url: "https://kala.example/diwali" }),
        block("fine-print", "Not valid on new arrivals"),
      ],
      ...over,
    });

  it("passes a poster that copies the input", () => {
    expect(checkDraft(posterDraft(), src)).toEqual([]);
  });

  it("rejects a number, word or URL the input does not have", () => {
    const x = posterDraft();
    x.blocks[1] = block("offer", "Flat 40% off");
    x.blocks[3] = block("cta", "Shop now", { url: "https://kala.example/sale" });
    const errors = checkDraft(x, src).join("\n");
    expect(errors).toMatch(/offer line "Flat 40% off".*\(40\)/);
    expect(errors).toMatch(/cta line "Shop now".*\(shop, now\)/);
    expect(errors).toMatch(/URL "https:\/\/kala.example\/sale" is not in the input/);
  });

  it("wants one headline at most, an offer or headline at least, and no blocks on a list", () => {
    expect(checkDraft(posterDraft({ blocks: [block("offer", "Flat 30% off")] }), src)).toEqual([]);
    expect(checkDraft(posterDraft({ blocks: [block("headline", "Diwali sale"), block("headline", "Flat 30% off")] }), src).join()).toMatch(/at most one headline/);
    expect(checkDraft(posterDraft({ blocks: [block("when", "1 to 5 November 2026")] }), src).join()).toMatch(/needs a headline/);
    expect(checkDraft(draft({ blocks: [block("headline", "Corner Cafe")] }), source(INPUT)).join()).toMatch(/A menu has no blocks/);
  });

  it("builds blocks with the QR link from the call to action and the kind's defaults", () => {
    const result = toBrief(posterDraft());
    if (!result.ok) throw new Error(result.errors.join());
    const { menu, formats, menuUrl, assumptions } = result.value;
    expect(menu.kind).toBe("offer");
    expect(menu.blockOrder).toEqual(["headline", "offer", "when", "cta", "fine-print"]);
    expect(menu.blocks.when).toEqual({ type: "when", text: "1 to 5 November 2026", date: "2026-11-01" });
    expect(menu.blocks["fine-print"]).toEqual({ type: "text", role: "fine-print", text: "Not valid on new arrivals" });
    expect(menuUrl).toBe("https://kala.example/diwali");
    expect(formats).toEqual(["instagram-post"]);
    expect(assumptions.join()).toMatch(/an Instagram post/);
  });

  it("allows a poster with no products, but not one with nothing at all", () => {
    expect(toBrief(posterDraft({ sections: [] })).ok).toBe(true);
    expect(toBrief(posterDraft({ sections: [], blocks: [] })).ok).toBe(false);
  });
});
