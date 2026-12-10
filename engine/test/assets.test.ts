import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkPrompt, generateBackground, type ImageGenerator } from "../src/assets/generate";
import { PATTERN_IDS, patternSvg } from "../src/assets/patterns";
import { importStock, searchStock, type StockFetch } from "../src/assets/stock";
import { AssetStore, imageSize, sceneAsset, sniffImage, storeId } from "../src/assets/store";
import type { Brief } from "../src/brief/schema";
import { launchBrowser } from "../src/export/export";
import { loadMenu } from "../src/fixtures/load";
import { planScene } from "../src/plan/planner";
import { credits, exportProject, newProject, openIssues, ProjectEditor } from "../src/project/editor";
import type { Project } from "../src/project/project";
import { renderScene } from "../src/renderer";
import type { Scene } from "../src/schema";
import { getStyle } from "../src/styles";

let browser: Browser;
let start: Project;
let dir: string;
let store: AssetStore;
/** A real 640×400 PNG: a gradient, drawn by the browser. */
let png: Buffer;

beforeAll(async () => {
  browser = await launchBrowser();
  dir = await mkdtemp(join(tmpdir(), "mkimg-assets-"));
  store = new AssetStore(join(dir, "assets"));
  const page = await browser.newPage({ viewport: { width: 640, height: 400 } });
  await page.setContent(`<body style="margin:0;height:400px;background:linear-gradient(120deg,#c2410c,#fde68a)"></body>`);
  png = await page.screenshot({ type: "png" });
  await page.close();
  const menu = await loadMenu(join(import.meta.dirname, "..", "fixtures", "spice-route", "menu.json"));
  const brief: Brief = { menu, formats: ["a4", "instagram-post"], style: "editorial-warm", styleFromOwner: true, tone: [], questions: [], assumptions: [] };
  const scenes: Record<string, Scene> = {};
  for (const format of brief.formats) scenes[format] = (await planScene({ browser, brief, format })).scene!;
  start = newProject({ menu, style: "editorial-warm", scenes, now: new Date("2026-12-10T10:00:00Z") });
}, 180_000);
afterAll(async () => {
  await browser?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe("the image library", () => {
  it("knows images by their bytes, not their names, and reads their size", () => {
    expect(sniffImage(png)).toBe("image/png");
    expect(imageSize(png, "image/png")).toEqual({ width: 640, height: 400 });
    expect(sniffImage(new TextEncoder().encode("%PDF-1.7 not an image"))).toBeUndefined();
  });

  it("stores an upload with its licence and gives it back", async () => {
    const record = await store.put(png, { source: "upload", licence: "user-owned", title: "Front window" });
    expect(record).toMatchObject({ mime: "image/png", width: 640, height: 400, licence: "user-owned" });
    expect((await store.list()).map((r) => r.id)).toContain(record.id);
    expect((await store.dataUrl(record.id)).startsWith("data:image/png;base64,")).toBe(true);
    const asset = sceneAsset(record, [0.3, 0.6]);
    expect(asset.src).toBe(`upload:${record.id}`);
    expect(storeId(asset.src)).toBe(record.id);
  });

  it("refuses files that are not images, and ids that are not ids", async () => {
    await expect(store.put(new TextEncoder().encode("hello"), { source: "upload", licence: "user-owned", title: "x" })).rejects.toThrow(/not a JPEG/);
    await expect(store.get("../secrets")).rejects.toThrow(/Bad image id/);
    expect(storeId("https://example.com/a.jpg")).toBeUndefined();
    expect(storeId("pattern:dots")).toBeUndefined();
  });
});

describe("stock photos", () => {
  const id = "0b3c5c0e-8a2e-4a5e-9a51-3f4f1d8b2a11";
  const result = (license: string) => ({
    id,
    title: "Market spices",
    url: "https://img.example/spices.png",
    thumbnail: "https://img.example/t.jpg",
    width: 640,
    height: 400,
    creator: "A. Photographer",
    license,
    license_version: "4.0",
    license_url: "https://creativecommons.org/licenses/by/4.0/",
    attribution: '"Market spices" by A. Photographer is licensed under CC BY 4.0.',
    foreign_landing_url: "https://img.example/page",
    mature: false,
  });
  const fake =
    (license: string): StockFetch =>
    async (url) => {
      if (url.includes("?")) return Response.json({ results: [result(license), { ...result(license), id: "x", mature: true }] });
      if (url.endsWith(`${id}/`)) return Response.json(result(license));
      return new Response(new Uint8Array(png), { headers: { "content-type": "image/png" } });
    };

  it("searches openly licensed photos only, and drops mature ones", async () => {
    let asked = "";
    const found = await searchStock("spices", {
      aspect: "wide",
      fetch: async (url, init) => {
        asked = url;
        expect(init?.headers?.["user-agent"]).toBe("mkimg-design-engine/0.1");
        return fake("by")(url, init);
      },
    });
    expect(asked).toContain("license=cc0%2Cpdm%2Cby");
    expect(asked).toContain("aspect_ratio=wide");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ licence: "BY 4.0", creator: "A. Photographer" });
  });

  it("copies a photo into the library, with the credit its licence asks for", async () => {
    const record = await importStock(store, id, { fetch: fake("by") });
    expect(record).toMatchObject({ source: "stock", licence: "stock", credit: expect.stringContaining("A. Photographer") });
    const pd = await importStock(store, id, { fetch: fake("cc0") });
    expect(pd.licence).toBe("public-domain");
    expect(pd.credit).toBeUndefined();
    await expect(importStock(store, id, { fetch: fake("by-nc") })).rejects.toThrow(/does not allow/);
  });
});

describe("generated backgrounds", () => {
  const generator = (calls: string[]): ImageGenerator => ({
    generate: async (prompt) => {
      calls.push(prompt);
      return { data: png, mime: "image/png" };
    },
  });
  const palette = { paper: "#fbf6ee", ink: "#2b1d14", accent: "#b4532a" };

  it("refuses food, people and words before asking the model", async () => {
    expect(checkPrompt("a plate of biryani")).toMatch(/"plate"/);
    expect(checkPrompt("a smiling chef")).toMatch(/chef/);
    expect(checkPrompt("warm terracotta plaster with soft light")).toBeUndefined();
    const calls: string[] = [];
    await expect(generateBackground(store, generator(calls), "menu text in gold", palette, "4:5")).rejects.toThrow(/backgrounds and textures only/);
    expect(calls).toEqual([]);
  });

  it("stores what comes back as generated, with the prompt wrapped", async () => {
    const calls: string[] = [];
    const record = await generateBackground(store, generator(calls), "warm terracotta plaster", palette, "4:5");
    expect(record).toMatchObject({ source: "generated", licence: "generated" });
    expect(calls[0]).toContain("no text, letters");
    expect(calls[0]).toContain("#b4532a");
  });
});

describe("patterns", () => {
  it("draws every pattern from the design's own colours", () => {
    for (const id of PATTERN_IDS) {
      const svg = patternSvg(id, { paper: "#fbf6ee", ink: "#2b1d14", accent: "#b4532a" }, 800, 1000);
      expect(svg.startsWith("<svg")).toBe(true);
      expect(svg).not.toContain("NaN");
    }
  });
});

describe("photos and backgrounds in a project", () => {
  const editor = () => new ProjectEditor(browser, structuredClone(start), undefined, store);
  const html = (p: Project, format: string, urls?: Map<string, string>) =>
    renderScene({ menu: p.menu, scene: p.scenes[format]!, style: getStyle(p.style) }, urls ? { resolveAsset: (a) => urls.get(a.src) } : {});

  it("puts a pattern behind every page, under everything, and takes it away again", async () => {
    const e = editor();
    const { project } = await e.apply({ type: "set-background", asset: { src: "pattern:arches", licence: "generated", focal: [0.5, 0.5], ops: [] } });
    for (const format of project.formats) {
      const scene = project.scenes[format]!;
      const bgs = Object.values(scene.nodes).filter((n) => n.type === "image" && n.asset === "background");
      expect(bgs).toHaveLength(scene.pages);
      expect(bgs[0]).toMatchObject({ z: -10, bleed: "all" });
      expect(html(project, format)).toContain("data:image/svg+xml");
    }
    const cleared = (await e.apply({ type: "set-background", asset: null })).project;
    for (const scene of Object.values(cleared.scenes)) {
      expect(scene.assets.background).toBeUndefined();
      expect(Object.values(scene.nodes).some((n) => n.type === "image" && n.asset === "background")).toBe(false);
    }
  }, 120_000);

  it("keeps the background on every page when the page count changes", async () => {
    const e = editor();
    await e.apply({ type: "set-background", asset: { src: "pattern:dots", licence: "generated", focal: [0.5, 0.5], ops: [] } });
    const { project } = await e.apply({ type: "set-pages", format: "instagram-post", pages: 2 });
    const scene = project.scenes["instagram-post"]!;
    expect(scene.pages).toBe(2);
    const pages = Object.values(scene.nodes).filter((n) => n.type === "image" && n.asset === "background").map((n) => n.page);
    expect(pages.sort()).toEqual([0, 1]);
  }, 120_000);

  it("washes a photo background so the text keeps its contrast, and credits it on export", async () => {
    const record = await importStock(store, "0b3c5c0e-8a2e-4a5e-9a51-3f4f1d8b2a11", {
      fetch: async (url) =>
        url.endsWith("/")
          ? Response.json({ id: "0b3c5c0e-8a2e-4a5e-9a51-3f4f1d8b2a11", title: "Wall", url: "https://img.example/w.png", thumbnail: "", license: "by", license_url: "https://creativecommons.org/licenses/by/4.0/", attribution: "Wall by B. Shooter, CC BY 4.0", mature: false })
          : new Response(new Uint8Array(png)),
    });
    const e = editor();
    const { project } = await e.apply({ type: "set-background", asset: sceneAsset(record) });
    const bg = Object.values(project.scenes.a4!.nodes).find((n) => n.type === "image" && n.asset === "background");
    expect(bg?.type === "image" && bg.wash).toBeGreaterThan(0.5);
    expect(credits(project)).toEqual(["Background: Wall by B. Shooter, CC BY 4.0"]);
    // Contrast is measured over the real image, so the fit must not flag it.
    expect(Object.values(openIssues(project)).flat().filter((i) => i.kind === "low-contrast")).toEqual([]);
    const out = join(dir, "export");
    await exportProject(browser, project, out, store);
    expect(await readFile(join(out, "credits.txt"), "utf8")).toContain("B. Shooter");
  }, 120_000);

  it("sets the photo in every format with a photo slot, and refuses images not in the library", async () => {
    const e = editor();
    const hasHero = Object.values(e.project.scenes).some((s) => s.assets.hero);
    const record = await store.put(png, { source: "upload", licence: "user-owned", title: "Thali" });
    await expect(e.apply({ type: "set-photo", asset: { src: "upload:not-there", licence: "user-owned", focal: [0.5, 0.5], ops: [] } })).rejects.toThrow(/No image/);
    await expect(e.apply({ type: "set-photo", asset: { src: "https://example.com/x.jpg", licence: "user-owned", focal: [0.5, 0.5], ops: [] } })).rejects.toThrow(/library/);
    if (!hasHero) return;
    const { project } = await e.apply({ type: "set-photo", asset: sceneAsset(record) });
    const withHero = Object.entries(project.scenes).filter(([, s]) => s.assets.hero);
    for (const [format, scene] of withHero) {
      expect(scene.assets.hero!.src).toBe(`upload:${record.id}`);
      const urls = new Map([[`upload:${record.id}`, await store.dataUrl(record.id)]]);
      expect(html(project, format, urls)).toContain("data:image/png;base64");
    }
    const moved = (await e.apply({ type: "set-focal", key: "hero", focal: [0.2, 0.8] })).project;
    expect(withHero.every(([format]) => moved.scenes[format]!.assets.hero!.focal[0] === 0.2)).toBe(true);
  }, 120_000);
});
