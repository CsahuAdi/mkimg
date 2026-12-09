import { describe, expect, it } from "vitest";
import { EditRejected, editMenu, editScene, setPriceOps } from "../src/patch/apply";
import { allFixtures, clone, fixture, itemHtml, render } from "./helpers";

const NOW = new Date("2026-12-06T10:00:00.000Z");

describe("editMenu", () => {
  it("one price edit reaches every format that shows the dish", async () => {
    const scenes = (await allFixtures()).filter((f) => f.menu.id === "spice-route");
    expect(scenes.length).toBeGreaterThanOrEqual(5);
    const menu = editMenu(scenes[0]!.menu, setPriceOps("dal-makhani", 300), "user", NOW);
    for (const { scene } of scenes) {
      const dish = itemHtml(render(menu, scene), "dal-makhani");
      expect(dish, scene.id).toContain(">300<");
      expect(dish, scene.id).not.toContain("280");
    }
  });

  it("records who made the edit, when, and the exact operations", async () => {
    const { menu } = await fixture("spice-route", "table-tent");
    const ops = setPriceOps("kulfi", 160);
    const edited = editMenu(menu, ops, "ai", NOW);
    expect(edited.history).toEqual([{ at: NOW.toISOString(), author: "ai", ops }]);
    const again = editMenu(edited, setPriceOps("kulfi", 170), "user", NOW);
    expect(again.history.map((h) => h.author)).toEqual(["ai", "user"]);
  });

  it("never changes the document it was given", async () => {
    const { menu } = await fixture("spice-route", "table-tent");
    const before = clone(menu);
    editMenu(menu, setPriceOps("kulfi", 160), "user", NOW);
    expect(menu).toEqual(before);
  });

  it("addresses variants by index, so a full-plate price edit leaves the half plate alone", async () => {
    const { menu } = await fixture("corner-kettle", "a4-clean-modern");
    const edited = editMenu(menu, setPriceOps("masala-chai", 40, 1), "user", NOW);
    expect(edited.items["masala-chai"]!.prices).toEqual([
      { label: "Cutting", amount: 20 },
      { label: "Full", amount: 40 },
    ]);
  });

  it("rejects edits to history, version and id", async () => {
    const { menu } = await fixture("spice-route", "table-tent");
    for (const path of ["/history", "/history/0", "/version", "/id"]) {
      expect(() => editMenu(menu, [{ op: "replace", path, value: 2 }], "ai", NOW), path).toThrow(EditRejected);
    }
    expect(() => editMenu(menu, [{ op: "move", from: "/history", path: "/notes" }], "ai", NOW)).toThrow(EditRejected);
  });

  it("rejects an edit that would make the menu invalid, leaving the original intact", async () => {
    const { menu } = await fixture("spice-route", "table-tent");
    const before = clone(menu);
    expect(() => editMenu(menu, setPriceOps("kulfi", -5), "ai", NOW)).toThrow(/invalid/);
    // Removing a dish from its section without deleting the dish orphans it.
    expect(() => editMenu(menu, [{ op: "remove", path: "/sections/desserts/order/1" }], "ai", NOW)).toThrow(EditRejected);
    expect(menu).toEqual(before);
  });

  it("rejects a patch that does not apply", async () => {
    const { menu } = await fixture("spice-route", "table-tent");
    expect(() => editMenu(menu, setPriceOps("no-such-dish", 100), "ai", NOW)).toThrow(/does not apply/);
    expect(() => editMenu(menu, [], "ai", NOW)).toThrow(/at least one/);
  });

  it("adds a dish when the section order and the item arrive together", async () => {
    const { menu } = await fixture("spice-route", "table-tent");
    const edited = editMenu(
      menu,
      [
        { op: "add", path: "/items/rasmalai", value: { name: "Rasmalai", diet: "veg", prices: [{ amount: 170 }] } },
        { op: "add", path: "/sections/desserts/order/-", value: "rasmalai" },
      ],
      "ai",
      NOW,
    );
    expect(edited.items.rasmalai).toMatchObject({ name: "Rasmalai", available: true, tags: [], addons: [] });
    expect(edited.sections.desserts!.order).toEqual(["gulab-jamun", "kulfi", "rasmalai"]);
  });
});

describe("editScene", () => {
  it("moves a node to another slot and records the user's change", async () => {
    const { scene } = await fixture("spice-route", "table-tent");
    const edited = editScene(
      scene,
      [
        { op: "replace", path: "/nodes/qr/slot", value: { col: [5, 6], row: [11, 14] } },
        { op: "add", path: "/nodes/qr/userSet/-", value: "slot" },
      ],
      "user",
      NOW,
    );
    expect(edited.nodes.qr!.slot).toEqual({ col: [5, 6], row: [11, 14] });
    expect(edited.nodes.qr!.userSet).toEqual(["slot"]);
    expect(edited.history).toHaveLength(1);
  });

  it("rejects a move off the grid", async () => {
    const { scene } = await fixture("spice-route", "table-tent");
    expect(() => editScene(scene, [{ op: "replace", path: "/nodes/qr/slot", value: { col: [5, 7], row: [12, 14] } }], "ai", NOW)).toThrow(
      EditRejected,
    );
  });
});
