import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exportScene, launchBrowser, openScenePage, type Issue } from "../src/export/export";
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

/** A flat-colour "photo" of a given pixel size, standing in for an upload. */
const photo = (fill: string, w = 2400, h = 1600) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${fill}"/></svg>`)}`;

async function issues(menu: MenuDocument, scene: Scene, url?: string): Promise<string[]> {
  const { report } = await exportScene(browser, { menu, scene, style: getStyle(scene.style.id) }, { outDir: "/tmp", basename: "unused", formats: [], resolveAsset: () => url });
  return report.issues.map((i: Issue) => `${i.kind}:${i.nodeId ?? ""}`);
}

/** The table tent with an uploaded hero photo, and the title moved on top of it. */
async function titleOverPhoto(): Promise<{ menu: MenuDocument; scene: Scene }> {
  const { menu, scene } = await fixture("spice-route", "table-tent");
  const s = clone(scene);
  s.assets.hero = { src: "upload:hero", licence: "user-owned", focal: [0.5, 0.5], ops: [] };
  const { title, ...rest } = s.nodes;
  // Later nodes paint on top: the title goes after the photo.
  s.nodes = { ...rest, title: { ...title!, slot: { col: [1, 6], row: [4, 5] } } };
  return { menu, scene: s };
}

describe("code checks", () => {
  it("measures contrast against the photo behind the text", { timeout: 60_000 }, async () => {
    const { menu, scene } = await titleOverPhoto();
    expect(await issues(menu, scene, photo("#2B2622"))).toContain("low-contrast:title");
    expect(await issues(menu, scene, photo("#F4EEE2"))).not.toContain("low-contrast:title");
  });

  it("finds text in a colour too close to its background", { timeout: 60_000 }, async () => {
    const { menu, scene } = await fixture("spice-route", "table-tent");
    expect(await issues(menu, scene)).toEqual([]);
    const pale = clone(scene);
    pale.style.overrides = { accent: "#E9DFCC" };
    expect((await issues(menu, pale)).filter((k) => k.startsWith("low-contrast"))).toContain("low-contrast:mains");
  });

  it("draws Hindi with the style's companion font, and finds scripts no font covers", { timeout: 60_000 }, async () => {
    const { menu, scene } = await fixture("spice-route", "table-tent");
    const first = menu.sections.mains!.order[0]!;
    for (const styleId of ["editorial-warm", "street-bold", "clean-modern"]) {
      const hindi = clone(menu);
      hindi.items[first]!.name = "पनीर टिक्का";
      hindi.sections.mains!.name = "थाली";
      const s = clone(scene);
      s.style.id = styleId;
      const { report } = await exportScene(browser, { menu: hindi, scene: s, style: getStyle(styleId) }, { outDir: "/tmp", basename: "unused", formats: [] });
      expect(report.issues.filter((i) => i.kind === "missing-glyph"), styleId).toEqual([]);
    }
    const tamil = clone(menu);
    tamil.items[first]!.name = "பனீர் டிக்கா";
    const { report } = await exportScene(browser, { menu: tamil, scene, style: getStyle(scene.style.id) }, { outDir: "/tmp", basename: "unused", formats: [] });
    const glyph = report.issues.find((i) => i.kind === "missing-glyph");
    expect(glyph).toMatchObject({ nodeId: "mains" });
    expect(glyph!.detail).toMatch(/ப/);
  });

  it("finds a photo too small to print sharply", { timeout: 60_000 }, async () => {
    const { menu, scene } = await titleOverPhoto();
    expect(await issues(menu, scene, photo("#F4EEE2", 160, 100))).toContain("low-resolution:hero");
    expect(await issues(menu, scene, photo("#F4EEE2"))).not.toContain("low-resolution:hero");
  });

  it("keeps content inside the margins and clear of platform controls", { timeout: 60_000 }, async () => {
    const { menu, scene } = await fixture("spice-route", "table-tent");
    const moved = clone(scene);
    moved.nodes.notes = { ...moved.nodes.notes!, placement: "manual", frame: { x: 2, y: 190, w: 50, h: 12, rotation: 0 } };
    moved.canvas.safe = { top: 25, right: 0, bottom: 0, left: 0 };
    const found = await issues(menu, moved);
    expect(found).toContain("outside-margin:notes");
    expect(found).toContain("unsafe-area:label");
  });

  it("gives the critic an image no larger than it needs", { timeout: 60_000 }, async () => {
    const { menu, scene } = await fixture("spice-route", "instagram-post");
    const sp = await openScenePage(browser, { menu, scene, style: getStyle(scene.style.id) });
    try {
      const full = await sp.image();
      expect([full.width, full.height]).toEqual([1080, 1080]);
      const small = await sp.image(500);
      expect([small.width, small.height]).toEqual([500, 500]);
      expect(Buffer.from(small.data, "base64").subarray(1, 4).toString()).toBe("PNG");
    } finally {
      await sp.close();
    }
  });
});
