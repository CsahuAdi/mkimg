import { join } from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { autoDecor, autoDivider, DECOR_IDS, decorSvg, DIVIDER_ORNAMENTS, dividerMotif } from "../src/assets/ornaments";
import { defaultPlan } from "../src/compose/auto";
import { buildScene } from "../src/compose/compositions";
import { FORMATS } from "../src/compose/formats";
import { launchBrowser, openScenePage } from "../src/export/export";
import { loadMenu } from "../src/fixtures/load";
import { carryOver } from "../src/project/editor";
import { Scene } from "../src/schema";
import { getStyle } from "../src/styles";
import { FIXTURES, render } from "./helpers";

const load = (id: string) => loadMenu(join(FIXTURES, id, "menu.json"));

describe("ornaments", () => {
  it("chooses a festival's motif, and a style's divider, when the owner has not", async () => {
    expect(autoDecor(await load("diwali-sale"))).toBe("diyas");
    expect(autoDecor(await load("jazz-night"))).toBe("none");
    expect(autoDecor(await load("spice-route"))).toBe("none");
    expect(autoDivider("editorial-warm")).toBe("diamond");
    expect(autoDivider("clean-modern")).toBe("plain");
    for (const id of DIVIDER_ORNAMENTS) if (id !== "plain") expect(dividerMotif(id), id).toMatch(/^<svg viewBox="0 0 24 12" aria-hidden="true">/);
  });

  it("draws the page decor in the page's own colours, and keeps the owner's choice through a new layout", async () => {
    const menu = await load("diwali-sale");
    const style = getStyle("editorial-warm");
    const scene = Scene.parse(buildScene({ menu, format: "a4", style, plan: defaultPlan(menu, "a4", style.id) }));
    const html = render(menu, scene);
    expect(html).toContain('data-decor="diyas"');
    // Colours come from the page's variables, never fixed in the drawing.
    expect(decorSvg("confetti", 210, 297, 14)).not.toMatch(/#[0-9a-f]{3,6}/i);
    expect(render(menu, { ...scene, decor: { page: "none" } })).not.toContain("data-decor");
    const chosen = { ...scene, decor: { page: "frame" as const, divider: "dots" as const } };
    expect(carryOver(chosen, scene).scene.decor).toEqual({ page: "frame", divider: "dots" });
  });
});

describe("ornaments stay in the margin", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await launchBrowser();
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
  });

  it("never draws inside the grid, where text goes, in any format", async () => {
    const menu = await load("jazz-night");
    const style = getStyle("clean-modern");
    for (const format of ["a4", "instagram-post", "instagram-story"] as const) {
      const scene = Scene.parse(buildScene({ menu, format, style, plan: defaultPlan(menu, format, style.id) }));
      for (const page of DECOR_IDS.filter((d) => d !== "none")) {
        const sp = await openScenePage(browser, { menu, scene: { ...scene, decor: { page } }, style });
        try {
          const outside = await sp.page.evaluate(() => {
            const grid = document.querySelector(".ms-grid")!.getBoundingClientRect();
            const shapes = [...document.querySelectorAll(".ms-decor path, .ms-decor rect, .ms-decor circle")];
            // A frame's rectangle surrounds the grid; its stroke is what must stay outside.
            return shapes.every((el) => {
              if (el.tagName === "rect" && (el.classList.contains("s") || el.classList.contains("sm"))) {
                const r = el.getBoundingClientRect();
                return r.left < grid.left && r.top < grid.top && r.right > grid.right && r.bottom > grid.bottom;
              }
              const r = el.getBoundingClientRect();
              return r.right <= grid.left + 0.5 || r.left >= grid.right - 0.5 || r.bottom <= grid.top + 0.5 || r.top >= grid.bottom - 0.5;
            });
          });
          expect(outside, `${format} ${page}`).toBe(true);
        } finally {
          await sp.page.close();
        }
      }
    }
    expect(FORMATS["instagram-story"].canvas.grid.margin).toBeGreaterThan(0);
  }, 120_000);
});
