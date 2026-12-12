import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launchBrowser } from "../src/export/export";
import { ScriptedModel } from "../src/llm/model";
import { CritiqueOutput } from "../src/quality/critique";
import { actionsToOps, type FixOutput } from "../src/quality/fixer";
import { reviewScene } from "../src/quality/review";
import type { MenuDocument, Scene } from "../src/schema";
import { getStyle } from "../src/styles";
import { clone, fixture } from "./helpers";

let browser: Browser;
beforeAll(async () => {
  browser = await launchBrowser();
}, 60_000);
afterAll(async () => {
  await browser?.close();
});

const noNotes: CritiqueOutput = { verdict: "ready", issues: [] };
const fix = (actions: FixOutput["actions"], unresolved: FixOutput["unresolved"] = []): FixOutput => ({ actions, unresolved });
const moveMainsBack = { action: "move" as const, nodeId: "mains", cols: { first: 1, last: 6 }, rows: { first: 6, last: 8 } };

/** The table tent with its mains list squeezed into one row: an overflow the fixer can undo. */
async function cramped(): Promise<{ menu: MenuDocument; scene: Scene }> {
  const { menu, scene } = await fixture("spice-route", "table-tent");
  const s = clone(scene);
  s.nodes.mains!.slot = { col: [1, 6], row: [6, 6] };
  return { menu, scene: s };
}

const review = (model: ScriptedModel, menu: MenuDocument, scene: Scene, maxRounds?: number) =>
  reviewScene({ model, browser, input: { menu, scene, style: getStyle(scene.style.id) }, ...(maxRounds ? { maxRounds } : {}) });

describe("actionsToOps", () => {
  it("turns layout actions into patches, and checks each one", async () => {
    const { scene } = await fixture("spice-route", "table-tent");
    const s = clone(scene);
    s.nodes.notes = { ...s.nodes.notes!, placement: "manual", frame: { x: 9, y: 190, w: 50, h: 10, rotation: 0 } };
    s.nodes.qr!.userSet = ["position"];
    const result = actionsToOps(s, [
      { action: "move", nodeId: "title", cols: { first: 1, last: 6 }, rows: { first: 2, last: 4 } },
      { action: "photo-focus", nodeId: "hero", x: 0.3, y: 0.6 },
      { action: "move", nodeId: "desserts", cols: { first: 1, last: 9 }, rows: { first: 12, last: 13 } },
      { action: "move", nodeId: "ghost", cols: { first: 1, last: 2 }, rows: { first: 1, last: 2 } },
      { action: "align", nodeId: "notes", align: "center" },
      { action: "move", nodeId: "qr", cols: { first: 5, last: 6 }, rows: { first: 13, last: 14 } },
      { action: "align", nodeId: "mains", align: "center" },
    ]);
    expect(result.ops).toEqual([
      { op: "replace", path: "/nodes/title/slot", value: { col: [1, 6], row: [2, 4] } },
      { op: "add", path: "/assets/hero/focal", value: [0.3, 0.6] },
    ]);
    expect(result.rejected.map((r) => r.reason)).toEqual([
      expect.stringMatching(/runs past the 6 × 14 grid/),
      'There is no element "ghost"',
      expect.stringMatching(/placed by the owner/),
      "The owner set position on \"qr\"",
      expect.stringMatching(/works on text elements/),
    ]);
  });
});

describe("reviewScene", () => {
  it("fixes what the code checks find, then lets the critic look", { timeout: 90_000 }, async () => {
    const { menu, scene } = await cramped();
    const model = new ScriptedModel({ fix: [fix([moveMainsBack])], critique: [noNotes] });
    const result = await review(model, menu, scene);
    expect(result.clean).toBe(true);
    expect(result.rounds.map((r) => r.outcome)).toEqual(["improved"]);
    expect(result.scene.nodes.mains!.slot).toEqual({ col: [1, 6], row: [6, 8] });
    // Code checks first: the critic sees only a page that passes them, with the image attached.
    expect(model.requests.map((r) => r.task)).toEqual(["fix", "critique"]);
    expect(model.requests[0]!.user).toMatch(/\[check: overflow\] mains:/);
    expect(model.requests[1]!.images?.[0]?.mediaType).toBe("image/png");
    expect(model.requests[1]!.user).toContain('"id": "mains"');
  });

  it("acts on the critic's major points, not its minor ones", { timeout: 90_000 }, async () => {
    const { menu, scene } = await fixture("spice-route", "table-tent");
    const notes: CritiqueOutput = {
      verdict: "needs-work",
      issues: [
        { nodeId: "title", category: "hierarchy", severity: "major", problem: "The name is crowded by the label above it.", suggestion: "Give the title another row." },
        { nodeId: "qr", category: "alignment", severity: "minor", problem: "The QR code sits a touch high.", suggestion: "Align it to the notes." },
      ],
    };
    const model = new ScriptedModel({
      critique: [notes, noNotes],
      fix: [fix([{ action: "valign", nodeId: "title", valign: "end" }])],
    });
    const result = await review(model, menu, scene);
    expect(model.requests.map((r) => r.task)).toEqual(["critique", "fix", "critique"]);
    expect(model.requests[1]!.user).toMatch(/\[critique: hierarchy\] title: The name is crowded/);
    expect(model.requests[1]!.user).not.toMatch(/QR code sits/);
    expect(result.rounds[0]!.outcome).toBe("improved");
    expect(result.scene.nodes.title!.valign).toBe("end");
    expect(result.clean).toBe(true);
  });

  it("reverts a round that makes the page worse, and tells the fixer why", { timeout: 90_000 }, async () => {
    const { menu, scene } = await cramped();
    const ontoStarters = { action: "move" as const, nodeId: "mains", cols: { first: 1, last: 6 }, rows: { first: 6, last: 10 } };
    const model = new ScriptedModel({ fix: [fix([ontoStarters]), fix([moveMainsBack])], critique: [noNotes] });
    const result = await review(model, menu, scene);
    expect(result.rounds.map((r) => r.outcome)).toEqual(["reverted", "improved"]);
    expect(model.requests[1]!.user).toMatch(/Rejected last time:[\s\S]*made the page no better/);
    expect(result.clean).toBe(true);
  });

  it("stops after three rounds and explains what is left", { timeout: 120_000 }, async () => {
    const { menu, scene } = await cramped();
    const useless = fix([{ action: "valign", nodeId: "mains", valign: "center" }], [{ issue: 1, note: "The mains need more room than the panel has." }]);
    const model = new ScriptedModel({ fix: [useless, useless, useless] });
    const result = await review(model, menu, scene);
    expect(result.rounds).toHaveLength(3);
    expect(result.clean).toBe(false);
    expect(result.notes).toContainEqual({ nodeId: "mains", text: expect.stringMatching(/Content needs .* The mains need more room than the panel has\./) });
  });

  it("leaves the owner's own problems to the owner", { timeout: 60_000 }, async () => {
    const { menu, scene } = await fixture("spice-route", "table-tent");
    const draft = clone(menu);
    draft.items.kulfi!.prices = [];
    const model = new ScriptedModel({ critique: [noNotes] });
    const result = await review(model, draft, scene);
    expect(model.requests.map((r) => r.task)).toEqual(["critique"]);
    expect(result.clean).toBe(true);
    expect(result.notes).toEqual([{ nodeId: "desserts", text: "This dish has no price" }]);
  });

  it("keeps going without a critique when the critic fails", { timeout: 60_000 }, async () => {
    const { menu, scene } = await fixture("spice-route", "table-tent");
    const result = await review(new ScriptedModel({ critique: [new Error("overloaded")] }), menu, scene);
    expect(result.final.critiqueError).toBe("overloaded");
    expect(result.rounds).toEqual([]);
  });
});
