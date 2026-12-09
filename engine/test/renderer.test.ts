import { describe, expect, it } from "vitest";
import { renderScene } from "../src/renderer";
import { getStyle } from "../src/styles";
import { allFixtures, clone, fixture, itemHtml, render } from "./helpers";

describe("renderScene", () => {
  it("is deterministic: the same scene always gives the same HTML", async () => {
    for (const { menu, scene } of await allFixtures()) {
      expect(render(menu, scene)).toBe(render(clone(menu), clone(scene)));
    }
  });

  it("marks every scene node exactly once, including group children", async () => {
    for (const { menu, scene } of await allFixtures()) {
      const html = render(menu, scene);
      for (const id of Object.keys(scene.nodes)) {
        expect(html.split(`data-node-id="${id}"`).length - 1, `${scene.id} → ${id}`).toBe(1);
      }
    }
  });

  it("refuses a menu or style the scene does not name", async () => {
    const { menu, scene } = await fixture("spice-route", "table-tent");
    const other = await fixture("corner-kettle", "a5-counter-card");
    expect(() => renderScene({ menu: other.menu, scene, style: getStyle(scene.style.id) })).toThrow(/renders menu "spice-route"/);
    expect(() => renderScene({ menu, scene, style: getStyle("street-bold") })).toThrow(/uses style "editorial-warm"/);
  });

  it("shows a description only when the owner wrote one", async () => {
    const { menu, scene } = await fixture("corner-kettle", "a4-clean-modern");
    const html = render(menu, scene);
    expect(itemHtml(html, "bun-maska")).toContain('<p class="ms-item-desc">Soft bun, salted butter, a pinch of sugar</p>');
    expect(itemHtml(html, "veg-puff")).not.toContain("ms-item-desc");
    expect(html.split('<p class="ms-item-desc">').length - 1).toBe(1);
  });

  it("prints every price variant with its label", async () => {
    const { menu, scene } = await fixture("corner-kettle", "a4-clean-modern");
    const chai = itemHtml(render(menu, scene), "masala-chai")!;
    expect(chai).toMatch(/Cutting<\/span>20<span class="ms-price-sep"[^>]*>\/<\/span><span class="ms-price-label">Full<\/span>35/);
  });

  it("lists add-ons with their prices", async () => {
    const { menu, scene } = await fixture("corner-kettle", "a4-clean-modern");
    expect(itemHtml(render(menu, scene), "masala-maggi")).toContain("Add: Cheese 20 · Egg 15");
  });

  it("gives each diet mark a readable label", async () => {
    const { menu, scene } = await fixture("corner-kettle", "a4-clean-modern");
    const html = render(menu, scene);
    expect(itemHtml(html, "egg-puff")).toContain('aria-label="Contains egg"');
    expect(itemHtml(html, "veg-puff")).toContain('aria-label="Vegetarian"');
    const sr = await fixture("spice-route", "table-tent");
    expect(itemHtml(render(sr.menu, sr.scene), "butter-chicken")).toContain('aria-label="Non-vegetarian"');
  });

  it("leaves unavailable dishes off the page", async () => {
    const { menu, scene } = await fixture("corner-kettle", "a4-clean-modern");
    expect(menu.items["kashmiri-kahwa"]?.available).toBe(false);
    expect(render(menu, scene)).not.toContain("Kashmiri kahwa");
  });

  it("flags a dish with no price instead of inventing one", async () => {
    const { menu, scene } = await fixture("spice-route", "table-tent");
    const draft = clone(menu);
    draft.items.kulfi!.prices = [];
    const kulfi = itemHtml(render(draft, scene), "kulfi")!;
    expect(kulfi).toContain('data-issue="missing-price"');
    expect(kulfi).toContain("Price needed");
  });

  it("formats rupees with the Indian grouping when a style shows the symbol", async () => {
    const { menu, scene } = await fixture("spice-route", "table-tent");
    const pricey = clone(menu);
    pricey.items["lamb-rogan-josh"]!.prices = [{ amount: 125000 }];
    const style = { ...getStyle("editorial-warm"), list: { ...getStyle("editorial-warm").list, priceFormat: "symbol" as const } };
    const html = renderScene({ menu: pricey, scene, style });
    expect(itemHtml(html, "lamb-rogan-josh")).toContain("₹1,25,000");
  });

  it("places manual nodes absolutely, in the canvas unit, outside the grid", async () => {
    const { menu, scene } = await fixture("spice-route", "a4-editorial-warm");
    const html = render(menu, scene);
    const hero = html.match(/<div class="[^"]*" data-node-id="hero"[^>]*>/)![0];
    expect(hero).toContain("ms-manual");
    expect(hero).toContain("left:14mm;top:48.25mm;width:120mm;height:86mm");
    const grid = html.split("\n").find((line) => line.startsWith('<div class="ms-grid">'))!;
    expect(grid).not.toContain('data-node-id="hero"');
  });

  it("keeps style tokens in CSS variables, with scene overrides applied", async () => {
    const { menu, scene } = await fixture("spice-route", "table-tent");
    const branded = clone(scene);
    branded.style.overrides = { accent: "#0055AA" };
    const html = render(menu, branded);
    expect(html).toContain("--ms-accent:#0055AA");
    expect(html).toContain(`--ms-paper:${getStyle("editorial-warm").palette.paper}`);
  });

  it("escapes menu text", async () => {
    const { menu, scene } = await fixture("spice-route", "table-tent");
    const hostile = clone(menu);
    hostile.title = `<script>alert("x")</script>`;
    const html = render(hostile, scene);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("flags a text node whose binding is empty", async () => {
    const { menu, scene } = await fixture("spice-route", "table-tent");
    const noSubtitle = clone(menu);
    delete noSubtitle.subtitle;
    expect(render(noSubtitle, scene)).toMatch(/data-node-id="label"[^>]*data-issue="empty-binding"/);
  });

  it("draws a real QR code in dark modules on white", async () => {
    const { menu, scene } = await fixture("spice-route", "table-tent");
    const html = render(menu, scene);
    expect(html).toMatch(/<svg class="ms-qr-code"[^>]*><path d="M[^"]+"/);
    expect(html).toContain("background:#FFFFFF;color:#111111");
  });
});

describe("joining scripts", () => {
  it("keeps tracking off Devanagari, so headings do not fall apart", async () => {
    const { textHtml } = await import("../src/renderer/render");
    expect(textHtml("थाली & Chai")).toBe('<span class="ms-script">थाली</span> &amp; Chai');
    expect(textHtml("गुलाब जामुन (2)")).toBe('<span class="ms-script">गुलाब</span> <span class="ms-script">जामुन</span> (2)');
    expect(textHtml("Masala chai")).toBe("Masala chai");
  });

  it("puts each style's Devanagari companion after its Latin font", () => {
    for (const id of ["editorial-warm", "street-bold", "clean-modern"]) {
      const style = getStyle(id);
      expect(style.fonts.display.companions?.[0]?.subset, id).toBe("devanagari");
      expect(style.fonts.body.companions?.[0]?.subset, id).toBe("devanagari");
    }
  });
});
