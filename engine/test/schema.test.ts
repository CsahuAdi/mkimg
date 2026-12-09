import { describe, expect, it } from "vitest";
import { MenuDocument, Scene } from "../src/schema";
import { allFixtures, clone, fixture } from "./helpers";

function messages(result: { success: boolean; error?: { issues: { message: string }[] } }): string[] {
  return result.error?.issues.map((i) => i.message) ?? [];
}

describe("fixtures", () => {
  it("every hand-written scene and its menu parse", async () => {
    const loaded = await allFixtures();
    expect(loaded.length).toBeGreaterThanOrEqual(8);
    for (const { scene, menu } of loaded) {
      expect(scene.menu).toBe(menu.id);
    }
  });
});

describe("menu document", () => {
  it("rejects a dish listed in two sections", async () => {
    const { menu } = await fixture("spice-route", "table-tent");
    const bad = clone(menu);
    bad.sections.mains!.order.push("kulfi");
    expect(messages(MenuDocument.safeParse(bad)).join()).toMatch(/kulfi/);
  });

  it("rejects a dish that no section lists", async () => {
    const { menu } = await fixture("spice-route", "table-tent");
    const bad = clone(menu);
    bad.sections.desserts!.order = ["gulab-jamun"];
    expect(MenuDocument.safeParse(bad).success).toBe(false);
  });

  it("rejects a section missing from sectionOrder, and an unknown one in it", async () => {
    const { menu } = await fixture("spice-route", "table-tent");
    const missing = clone(menu);
    missing.sectionOrder = ["starters", "mains"];
    expect(MenuDocument.safeParse(missing).success).toBe(false);
    const unknown = clone(menu);
    unknown.sectionOrder.push("drinks");
    expect(MenuDocument.safeParse(unknown).success).toBe(false);
  });

  it("allows a dish with no price yet, so the checker can flag it", async () => {
    const { menu } = await fixture("spice-route", "table-tent");
    const draft = clone(menu);
    draft.items.kulfi!.prices = [];
    expect(MenuDocument.safeParse(draft).success).toBe(true);
  });

  it("rejects negative prices and unknown diet marks", async () => {
    const { menu } = await fixture("spice-route", "table-tent");
    const negative = clone(menu);
    negative.items.kulfi!.prices = [{ amount: -1 }];
    expect(MenuDocument.safeParse(negative).success).toBe(false);
    const diet = clone(menu) as unknown as { items: Record<string, { diet: string }> };
    diet.items.kulfi!.diet = "vegan";
    expect(MenuDocument.safeParse(diet).success).toBe(false);
  });
});

describe("scene", () => {
  it("rejects an auto node with no slot and a manual node with no frame", async () => {
    const { scene } = await fixture("spice-route", "table-tent");
    const noSlot = clone(scene);
    delete noSlot.nodes.notes!.slot;
    expect(messages(Scene.safeParse(noSlot))).toContain("Auto nodes need a grid slot");
    const noFrame = clone(scene);
    noFrame.nodes.notes!.placement = "manual";
    expect(messages(Scene.safeParse(noFrame))).toContain("Manual nodes need a frame");
  });

  it("rejects a slot that runs past the grid", async () => {
    const { scene } = await fixture("spice-route", "table-tent");
    const bad = clone(scene);
    bad.nodes.notes!.slot = { col: [1, 7], row: [14, 14] };
    expect(messages(Scene.safeParse(bad)).join()).toMatch(/runs past the 6 × 14 grid/);
  });

  it("rejects an image whose asset does not exist", async () => {
    const { scene } = await fixture("spice-route", "table-tent");
    const bad = clone(scene);
    delete bad.assets.hero;
    expect(messages(Scene.safeParse(bad))).toContain('Unknown asset "hero"');
  });

  it("rejects bad groups: unknown child, child in two groups, groups in a loop", async () => {
    const { scene } = await fixture("spice-route", "a4-editorial-warm");
    const unknown = clone(scene);
    const left = unknown.nodes.left!;
    if (left.type !== "group") throw new Error("fixture changed: left should be a group");
    left.children.push("nope");
    expect(messages(Scene.safeParse(unknown))).toContain('Unknown node "nope"');

    const twice = clone(scene);
    twice.nodes.other = { type: "group", children: ["starters"], direction: "column", gap: 0, ...base(), slot: { col: [1, 2], row: [1, 1] } };
    expect(messages(Scene.safeParse(twice)).join()).toMatch(/already in group/);

    const loop = clone(scene);
    loop.nodes.a = { type: "group", children: ["b"], direction: "column", gap: 0, ...base(), slot: { col: [1, 2], row: [1, 1] } };
    loop.nodes.b = { type: "group", children: ["a"], direction: "column", gap: 0, ...base() };
    expect(messages(Scene.safeParse(loop))).toContain("Groups contain each other in a loop");
  });

  it("only lets a style override paper, ink and accent", async () => {
    const { scene } = await fixture("spice-route", "table-tent");
    const ok = clone(scene);
    ok.style.overrides = { accent: "#123456" };
    expect(Scene.safeParse(ok).success).toBe(true);
    const bad = clone(scene) as unknown as { style: { overrides: Record<string, string> } };
    bad.style.overrides = { muted: "#123456" };
    expect(Scene.safeParse(bad).success).toBe(false);
  });

  it("only binds item lists to a single section", async () => {
    const { scene } = await fixture("spice-route", "table-tent");
    const bad = clone(scene) as unknown as { nodes: Record<string, { bind: string }> };
    bad.nodes.mains!.bind = "menu:/items";
    expect(Scene.safeParse(bad).success).toBe(false);
  });
});

function base() {
  return { page: 0, z: 0, placement: "auto" as const, bleed: "none" as const, valign: "start" as const, userSet: [], snapped: [] };
}
