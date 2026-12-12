import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ICON_NAMES, blockIcon, sectionIconFor } from "../src/assets/icon-names";
import { iconSvg } from "../src/assets/icons";
import { defaultPlan } from "../src/compose/auto";
import { buildScene } from "../src/compose/compositions";
import { loadMenu } from "../src/fixtures/load";
import { contentOps } from "../src/project/project";
import { editMenu } from "../src/patch/apply";
import { MenuDocument, Scene } from "../src/schema";
import { getStyle } from "../src/styles";
import { FIXTURES, render } from "./helpers";

const load = (id: string) => loadMenu(join(FIXTURES, id, "menu.json"));
const poster = (menu: MenuDocument, format: "a4" | "instagram-post" = "a4") =>
  render(menu, Scene.parse(buildScene({ menu, format, style: getStyle("clean-modern"), plan: defaultPlan(menu, format, "clean-modern") })));
const icons = (html: string) => [...html.matchAll(/<span class="ms-icon"><svg[^>]*>/g)].length;

describe("icons", () => {
  it("draws every icon in the set as a plain line drawing in the text colour", () => {
    for (const name of ICON_NAMES) {
      const svg = iconSvg(name);
      expect(svg, name).toMatch(/^<svg[^>]*aria-hidden="true"/);
      expect(svg, name).toContain('stroke="currentColor"');
      // Sized by the box around it, never by the file.
      expect(svg.match(/^<svg[^>]*>/)![0], name).not.toMatch(/\s(width|height)=/);
      expect(svg, name).not.toMatch(/<(script|image|foreignObject)/);
    }
  });

  it("chooses an icon by rule for dates, times, places, contact lines and clear figures", () => {
    expect(blockIcon({ type: "when", text: "From 1 January" })).toBe("calendar");
    expect(blockIcon({ type: "when", text: "8 pm onwards" })).toBe("clock");
    expect(blockIcon({ type: "place", text: "Hall 2, Town Centre" })).toBe("map-pin");
    expect(blockIcon({ type: "cta", text: "Call 98450 12345 to book" })).toBe("phone");
    expect(blockIcon({ type: "text", role: "body", text: "Monday to Saturday: 8 am to 10 pm" })).toBe("clock");
    // Headlines and offers carry none: the words are the point.
    expect(blockIcon({ type: "text", role: "headline", text: "Open till 10 pm" })).toBeUndefined();
    expect(blockIcon({ type: "stat", text: "students appeared" })).toBe("graduation-cap");
    expect(blockIcon({ type: "stat", text: "above 95%" })).toBeUndefined();
    // The owner's choice wins, and "none" turns the rule off.
    expect(blockIcon({ type: "place", text: "Hall 2", icon: "store" })).toBe("store");
    expect(blockIcon({ type: "place", text: "Hall 2", icon: "none" })).toBeUndefined();
    expect(sectionIconFor("Hot coffee")).toBe("coffee");
    expect(sectionIconFor("House specials")).toBe("utensils");
  });

  it("puts the icon inside the line it belongs to, in every format", async () => {
    const menu = await load("new-hours");
    for (const format of ["a4", "instagram-post"] as const) {
      const html = poster(menu, format);
      // The date, and the two lines of hours.
      expect(icons(html), format).toBe(3);
      expect(html).toMatch(/<span class="ms-inner"><span class="ms-icon"><svg[^>]*>.*?<\/svg><\/span>From 1 January<\/span>/);
    }
    const exam = poster(await load("exam-results"));
    expect(exam).toMatch(/<span class="ms-stat-label"><span class="ms-icon">/);
  });

  it("lets the owner choose, hide or restore an icon, on lines and section headings", async () => {
    const menu = await load("new-hours");
    const edit = (m: MenuDocument, action: Parameters<typeof contentOps>[1]) => editMenu(m, contentOps(m, action), "user");
    const hidden = edit(menu, { type: "set-block-icon", block: "when", icon: "none" });
    expect(icons(poster(hidden))).toBe(2);
    const chosen = edit(hidden, { type: "set-block-icon", block: "emergency", icon: "phone" });
    expect(chosen.blocks.emergency).toMatchObject({ icon: "phone" });
    expect(icons(poster(chosen))).toBe(3);
    const restored = edit(chosen, { type: "set-block-icon", block: "when", icon: null });
    expect(restored.blocks.when).not.toHaveProperty("icon");
    expect(icons(poster(restored))).toBe(4);

    const cafe = await load("corner-kettle");
    const section = cafe.sectionOrder[0]!;
    const withIcon = edit(cafe, { type: "set-section-icon", section, icon: "coffee" });
    expect(withIcon.sections[section]!.icon).toBe("coffee");
    expect(edit(withIcon, { type: "set-section-icon", section, icon: "none" }).sections[section]).not.toHaveProperty("icon");
    // Only lines and figures carry one.
    const sales = await load("festive-sales");
    expect(() => contentOps(sales, { type: "set-block-icon", block: "sales", icon: "star" })).toThrow(/has no icon/);
  });
});
