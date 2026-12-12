import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { choosePicture, emptySlots, fallbackSubject, namesOwnItem, rankPictures, type PictureSlot } from "../src/assets/pictures";
import { openverse, pexels, pixabay, StockLibrary, type StockFetch, type StockProvider, type StockResult } from "../src/assets/stock";
import { AssetStore } from "../src/assets/store";
import type { Brief } from "../src/brief/schema";
import { launchBrowser } from "../src/export/export";
import { loadMenu } from "../src/fixtures/load";
import { planScene } from "../src/plan/planner";
import { startServer } from "../src/server/server";
import type { MenuDocument, Scene } from "../src/schema";

const FIXTURES = join(import.meta.dirname, "..", "fixtures");
let browser: Browser;
let dir: string;
let store: AssetStore;
let png: Buffer;

beforeAll(async () => {
  browser = await launchBrowser();
  dir = await mkdtemp(join(tmpdir(), "mkimg-pictures-"));
  store = new AssetStore(join(dir, "assets"));
  const page = await browser.newPage({ viewport: { width: 640, height: 400 } });
  await page.setContent(`<body style="margin:0;height:400px;background:linear-gradient(120deg,#0f766e,#fde68a)"></body>`);
  png = await page.screenshot({ type: "png" });
  await page.close();
}, 60_000);
afterAll(async () => {
  await browser?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

const file = () => new Response(new Uint8Array(png), { headers: { "content-type": "image/png" } });

async function scenesFor(fixture: string, formats: Brief["formats"]): Promise<{ menu: MenuDocument; scenes: Record<string, Scene> }> {
  const menu = await loadMenu(join(FIXTURES, fixture, "menu.json"));
  const brief: Brief = { menu, formats, style: "editorial-warm", styleFromOwner: true, tone: [], questions: [], assumptions: [] };
  const scenes: Record<string, Scene> = {};
  for (const format of formats) scenes[format] = (await planScene({ browser, brief, format })).scene!;
  return { menu, scenes };
}

describe("stock libraries", () => {
  it("searches Pixabay for safe photos in the slot's shape, and copies the file in with a credit", async () => {
    const asked: string[] = [];
    const hit = { id: 42, pageURL: "https://pixabay.com/photos/lamps-42/", tags: "diwali, oil lamps, festival", previewURL: "p", webformatURL: "w", largeImageURL: "https://cdn.example/l.jpg", imageWidth: 4000, imageHeight: 2500, user: "Asha" };
    const get: StockFetch = async (url) => {
      asked.push(url);
      return url.startsWith("https://pixabay.com/api/") ? Response.json({ hits: [hit] }) : file();
    };
    const p = pixabay("KEY", { fetch: get });
    const found = await p.search("diwali lamps", { aspect: "wide" });
    expect(asked[0]).toContain("key=KEY");
    expect(asked[0]).toContain("image_type=photo");
    expect(asked[0]).toContain("safesearch=true");
    expect(asked[0]).toContain("orientation=horizontal");
    expect(found[0]).toMatchObject({ id: "pixabay-42", source: "pixabay", width: 4000, tags: ["diwali", "oil lamps", "festival"], attribution: "Image by Asha from Pixabay" });
    const record = await p.import(store, "pixabay-42");
    // The search result's URLs expire, so the import asks for the image again by id.
    expect(asked[1]).toContain("id=42");
    expect(asked[2]).toBe("https://cdn.example/l.jpg");
    expect(record).toMatchObject({ source: "stock", licence: "stock", credit: "Image by Asha from Pixabay", sourceUrl: hit.pageURL });
  });

  it("sends the Pexels key as a header and downloads a print-sized copy of the original", async () => {
    const asked: { url: string; auth?: string }[] = [];
    const photo = { id: 7, width: 6000, height: 4000, url: "https://www.pexels.com/photo/7/", photographer: "Ravi", alt: "Solar panels in a field", src: { original: "https://images.pexels.com/7.jpeg", large2x: "", large: "", medium: "m" } };
    const get: StockFetch = async (url, init) => {
      asked.push({ url, ...(init?.headers?.authorization ? { auth: init.headers.authorization } : {}) });
      if (url.includes("/v1/search")) return Response.json({ photos: [photo] });
      if (url.includes("/v1/photos/7")) return Response.json(photo);
      return file();
    };
    const p = pexels("PKEY", { fetch: get });
    const [r] = await p.search("solar panels", { aspect: "tall" });
    expect(asked[0]).toMatchObject({ auth: "PKEY" });
    expect(asked[0]!.url).toContain("orientation=portrait");
    expect(r).toMatchObject({ id: "pexels-7", attribution: "Photo by Ravi on Pexels", title: "Solar panels in a field" });
    const record = await p.import(store, "pexels-7");
    expect(asked[2]!.url).toBe("https://images.pexels.com/7.jpeg?auto=compress&cs=tinysrgb&w=2400");
    expect(record.credit).toBe("Photo by Ravi on Pexels");
  });

  it("searches every library at once, keeps searches for a day, skips one that fails, and imports from the right one", async () => {
    let calls = 0;
    const result = (source: "pixabay" | "openverse", id: string): StockResult => ({ id, title: "t", thumbnail: "", licence: "x", attribution: "a", source });
    const good: StockProvider = { source: "pixabay", search: async () => (calls++, [result("pixabay", "pixabay-1")]), import: async (s) => s.put(png, { source: "stock", licence: "stock", title: "from pixabay" }) };
    const down: StockProvider = { source: "openverse", search: async () => { throw new Error("down"); }, import: async () => { throw new Error("down"); } };
    const lib = new StockLibrary([good, down]);
    expect((await lib.search("lamps")).map((r) => r.id)).toEqual(["pixabay-1"]);
    await lib.search("Lamps ");
    expect(calls).toBe(1);
    expect((await lib.import(store, "pixabay-1")).title).toBe("from pixabay");
    await expect(lib.import(store, "pexels-9")).rejects.toThrow(/No pexels key/);
    await expect(new StockLibrary([down]).search("lamps")).rejects.toThrow(/down/);
  });
});

describe("a picture in every design", () => {
  const slots: PictureSlot[] = [{ format: "a4", aspect: 2, widthPx: 1400 }];
  const r = (id: string, fields: Partial<StockResult>): StockResult => ({ id, title: "", thumbnail: "", licence: "x", attribution: "a", source: "pixabay", ...fields });

  it("ranks by what a photo shows, how little it is cropped and whether it is sharp enough, and drops the rest and any with people", () => {
    const ranked = rankPictures(
      [
        r("tall", { title: "oil lamps", tags: ["diwali"], width: 2000, height: 3000 }),
        r("blurry", { title: "diwali oil lamps", width: 400, height: 200 }),
        r("off-topic", { title: "a cat", width: 4000, height: 2000 }),
        r("best", { title: "Diwali oil lamps on a step", width: 4000, height: 2000, source: "pexels" }),
        r("people", { title: "diwali oil lamps", tags: ["woman", "festival"], width: 4000, height: 2000, source: "pexels" }),
      ],
      "diwali oil lamps",
      slots,
    );
    expect(ranked.map((x) => x.id)).toEqual(["best", "tall"]);
  });

  it("never searches for one of the owner's own dishes, and finds a subject in the content's words", async () => {
    const spice = await loadMenu(join(FIXTURES, "spice-route", "menu.json"));
    const dish = Object.values(spice.items)[0]!.name;
    expect(namesOwnItem(`${dish} close up`, spice)).toBe(true);
    expect(namesOwnItem("spices wooden table", spice)).toBe(false);
    expect(fallbackSubject(spice)).toBe("spices wooden table");
    expect(fallbackSubject(await loadMenu(join(FIXTURES, "diwali-sale", "menu.json")))).toBe("diwali oil lamps");
    expect(fallbackSubject(await loadMenu(join(FIXTURES, "jazz-night", "menu.json")))).toBe("live music stage lights");
  });

  it("fills every format's empty photo slot with one picture, sized for the slot", async () => {
    const { menu, scenes } = await scenesFor("jazz-night", ["a4", "instagram-story"]);
    const empty = emptySlots(scenes);
    expect(empty.map((s) => s.format)).toEqual(Object.keys(scenes).filter((f) => scenes[f]!.assets.hero));
    // A4 is print: its slot needs more pixels than its size in mm.
    const a4 = empty.find((s) => s.format === "a4");
    if (a4) expect(a4.widthPx).toBeGreaterThan(scenes.a4!.canvas.w);
    const searched: string[] = [];
    const lib = new StockLibrary([
      {
        source: "pixabay",
        search: async (q) => (searched.push(q), [r("pixabay-5", { title: "jazz club stage", tags: ["live music"], width: 5000, height: 5000 })]),
        import: async (s, id) => s.put(png, { source: "stock", licence: "stock", credit: "Image by Asha from Pixabay", title: id }),
      },
    ]);
    const chosen = await choosePicture({ stock: lib, store, menu, scenes, subject: "jazz club stage" });
    expect(searched).toEqual(["jazz club stage"]);
    expect(chosen?.record.title).toBe("pixabay-5");
    // A subject naming nothing the libraries have falls back to the content's own theme.
    searched.length = 0;
    const none = new StockLibrary([{ source: "openverse", search: async (q) => (searched.push(q), []), import: async () => { throw new Error("no"); } }]);
    expect(await choosePicture({ stock: none, store, menu, scenes, subject: "saxophone neon" })).toBeUndefined();
    // Each subject is tried with fewer words, then in any shape.
    expect(searched).toEqual(["saxophone neon", "saxophone neon", "live music stage lights", "live music", "stage lights", "live music"]);
  }, 120_000);

  it("opens a new design with a stock photo, not a placeholder, and says where it came from", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "mkimg-pic-server-"));
    const lib = new StockLibrary([
      {
        source: "pixabay",
        search: async () => [r("pixabay-8", { title: "spices on a wooden table", width: 6000, height: 4000 })],
        import: async (s) => s.put(png, { source: "stock", licence: "stock", credit: "Image by Asha from Pixabay", title: "Spices" }),
      },
    ]);
    const s = await startServer(0, { dataDir, fixturesDir: FIXTURES, stock: lib });
    try {
      const address = s.server.address();
      const base = `http://localhost:${typeof address === "object" && address ? address.port : 0}`;
      const res = await fetch(`${base}/api/projects/sample`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ fixture: "spice-route", formats: ["a4"] }) });
      const view = (await res.json()) as { project: { picture?: string; scenes: Record<string, Scene> }; notes: string[]; canUndo: boolean };
      expect(res.status).toBe(200);
      expect(view.project.picture).toBe("spices wooden table");
      expect(view.project.scenes.a4!.assets.hero).toMatchObject({ licence: "stock", credit: "Image by Asha from Pixabay" });
      expect(view.notes).toEqual(['The photo is a stock picture found for "spices wooden table"; its credit goes in credits.txt on export. Change it in the photo panel']);
      // The photo is how the design starts, not a change to undo.
      expect(view.canUndo).toBe(false);
    } finally {
      await s.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  }, 120_000);

  it("keeps Openverse as the library that needs no key", () => {
    expect(openverse().source).toBe("openverse");
  });
});
