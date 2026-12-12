import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { choosePicture, drawPictures, emptySlots, fallbackSubject, generatePicture, namesOwnItem, rankPictures, type PictureSlot } from "../src/assets/pictures";
import { checkScenePrompt, CloudflareImageGenerator, FallbackImageGenerator, MeteredImageGenerator, type ImageGenerator } from "../src/assets/generate";
import { ScriptedModel } from "../src/llm/model";
import { openverse, pexels, pixabay, StockLibrary, type StockFetch, type StockProvider, type StockResult } from "../src/assets/stock";
import { AssetError, AssetStore } from "../src/assets/store";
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
        r("tall", { title: "oil lamps", tags: ["diwali"], width: 2000, height: 3000, source: "pexels" }),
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
    expect(fallbackSubject(await loadMenu(join(FIXTURES, "jazz-night", "menu.json")))).toBe("microphone stage spotlight");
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
    expect(searched).toEqual(["saxophone neon", "saxophone neon", "microphone stage spotlight", "microphone stage", "stage spotlight", "microphone stage"]);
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

describe("the AI looks before a picture goes in", () => {
  const result = (id: string, title: string): StockResult => ({ id, title, thumbnail: `https://thumbs.example/${id}.png`, licence: "x", attribution: "a", source: "pixabay", width: 5000, height: 3000 });
  const thumbs = (async () => file()) as unknown as typeof fetch;

  it("shows the model the best-ranked results and uses the one it passes, not the top-ranked one", async () => {
    const { menu, scenes } = await scenesFor("jazz-night", ["a4"]);
    const imported: string[] = [];
    const lib = new StockLibrary([
      {
        source: "pixabay",
        search: async () => [result("pixabay-1", "jazz stage lights festival"), result("pixabay-2", "jazz stage lights")],
        import: async (s, id) => (imported.push(id), s.put(png, { source: "stock", licence: "stock", title: id })),
      },
    ]);
    const model = new ScriptedModel({
      critique: [{ pictures: [{ n: 1, shows: "a crowd at a concert", problems: ["people"], fit: 4 }, { n: 2, shows: "stage lights over an empty stage", problems: [], fit: 4 }] }],
    });
    const chosen = await choosePicture({ stock: lib, store, menu, scenes, subject: "jazz stage lights", model, fetch: thumbs });
    expect(imported).toEqual(["pixabay-2"]);
    expect(chosen?.reviewed).toBe(true);
    const asked = model.requests[0]!;
    expect(asked.images).toHaveLength(2);
    expect(asked.user).toContain("The photo should show: jazz stage lights.");
    // Nothing passes: nothing goes in.
    const strict = new ScriptedModel({ critique: [{ pictures: [{ n: 1, shows: "people", problems: ["people"], fit: 2 }, { n: 2, shows: "a blur", problems: ["poor-quality"], fit: 1 }] }, { pictures: [] }] });
    imported.length = 0;
    expect(await choosePicture({ stock: lib, store, menu, scenes, subject: "jazz stage lights", model: strict, fetch: thumbs })).toBeUndefined();
    expect(imported).toEqual([]);
  }, 120_000);

  it("draws a scene, has the model look at it, draws it again without what was wrong, and stores only what passed", async () => {
    const { menu, scenes } = await scenesFor("diwali-sale", ["instagram-post"]);
    const prompts: string[] = [];
    const generator: ImageGenerator = { generate: async (prompt) => (prompts.push(prompt), { data: new Uint8Array(png), mime: "image/png" }) };
    const model = new ScriptedModel({
      critique: [{ pictures: [{ n: 1, shows: "a woman lighting lamps", problems: ["people"], fit: 4 }] }, { pictures: [{ n: 1, shows: "oil lamps on steps", problems: [], fit: 5 }] }],
    });
    const before = (await store.list()).length;
    const made = await generatePicture({ generator, store, menu, scenes, subject: "diwali oil lamps on steps", palette: { paper: "#fff", ink: "#000", accent: "#c00" }, model });
    expect(made.record).toMatchObject({ source: "generated", licence: "generated", title: "diwali oil lamps on steps" });
    // Only what was turned down is listed.
    expect(made.attempts.map((a) => a.problems)).toEqual([["people"]]);
    expect(prompts[0]).toContain("A photograph of diwali oil lamps on steps");
    expect(prompts[0]).toContain("no people, faces, hands, text");
    expect(prompts[1]).toContain("Avoid: any person, face or hand.");
    // The failed picture was never stored.
    expect((await store.list()).length).toBe(before + 1);
  }, 120_000);

  it("never draws people, words, plated food or the owner's own products", async () => {
    expect(checkScenePrompt("diwali oil lamps")).toBeUndefined();
    expect(checkScenePrompt("spices on a wooden table")).toBeUndefined();
    expect(checkScenePrompt("a smiling chef")).toMatch(/never "chef"/);
    expect(checkScenePrompt("a sign saying sale")).toMatch(/never "sign"/);
    expect(checkScenePrompt("a plated biryani")).toMatch(/never "plated"/);
    expect(checkScenePrompt("butter chicken in a bowl", ["Butter chicken"])).toMatch(/would pass as yours/);
  });

  it("asks Cloudflare's FLUX for a picture with the token, and says when the day's allowance is used", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const ok = (async (url: string, init?: RequestInit) => (calls.push({ url, ...(init ? { init } : {}) }), Response.json({ success: true, result: { image: Buffer.from(png).toString("base64") } }))) as unknown as typeof fetch;
    const g = new CloudflareImageGenerator("acct", "tok", undefined, ok);
    const out = await g.generate("oil lamps", "1:1");
    expect(calls[0]!.url).toBe("https://api.cloudflare.com/client/v4/accounts/acct/ai/run/@cf/black-forest-labs/flux-1-schnell");
    expect((calls[0]!.init!.headers as Record<string, string>).authorization).toBe("Bearer tok");
    expect(JSON.parse(String(calls[0]!.init!.body))).toMatchObject({ prompt: "oil lamps", steps: 8 });
    expect(out.data.byteLength).toBe(png.byteLength);
    const spent = (async () => Response.json({ success: false, errors: [{ message: "you have used up your daily free allocation of 10,000 neurons" }] }, { status: 429 })) as unknown as typeof fetch;
    await expect(new CloudflareImageGenerator("acct", "tok", undefined, spent).generate("x", "1:1")).rejects.toMatchObject({ status: 429 });
    // The next generator takes over when one is out.
    const fallback = new FallbackImageGenerator([new CloudflareImageGenerator("acct", "tok", undefined, spent), g]);
    expect((await fallback.generate("oil lamps", "1:1")).mime).toBe("image/jpeg");
  });

  it("lays every format out without a photo slot when the owner wants no pictures", async () => {
    const menu = await loadMenu(join(FIXTURES, "spice-route", "menu.json"));
    const brief: Brief = { menu, formats: ["a4", "instagram-post"], style: "editorial-warm", styleFromOwner: true, tone: [], questions: [], assumptions: [] };
    const a4 = (await planScene({ browser, brief, format: "a4", noPhoto: true })).scene!;
    expect(a4.assets.hero).toBeUndefined();
    expect(Object.values(a4.nodes).some((n) => n.type === "image" && n.asset === "hero")).toBe(false);
    // A square menu post has no layout without a photo slot: it keeps the smallest one.
    const post = (await planScene({ browser, brief, format: "instagram-post", noPhoto: true })).scene!;
    const slot = Object.values(post.nodes).find((n) => n.type === "image" && n.asset === "hero");
    expect(slot).toBeDefined();
    const full = (await planScene({ browser, brief, format: "instagram-post" })).scene!;
    const fullSlot = Object.values(full.nodes).find((n) => n.type === "image" && n.asset === "hero");
    if (slot && "slot" in slot && slot.slot && fullSlot && "slot" in fullSlot && fullSlot.slot) expect(slot.slot.row[1] - slot.slot.row[0]).toBeLessThanOrEqual(fullSlot.slot.row[1] - fullSlot.slot.row[0]);
  }, 120_000);
});

describe("choosing pictures for a new design", () => {
  let base: string;
  let close: () => Promise<void>;
  let dataDir: string;
  const model = new ScriptedModel({ critique: [], fix: [] });
  const searched: string[] = [];
  /** A thumbnail the server itself serves, so the AI has something to look at. */
  let thumb = "";

  beforeAll(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "mkimg-pic-choice-"));
    const lib = new StockLibrary([
      {
        source: "pixabay",
        search: async (q) => (searched.push(q), [{ id: "pixabay-3", title: "jazz stage lights", thumbnail: thumb, licence: "x", attribution: "a", source: "pixabay" as const, width: 5000, height: 3000 }]),
        import: async (s) => s.put(png, { source: "stock", licence: "stock", title: "Stage" }),
      },
    ]);
    const s = await startServer(0, { dataDir, fixturesDir: FIXTURES, stock: lib, model });
    const address = s.server.address();
    base = `http://localhost:${typeof address === "object" && address ? address.port : 0}`;
    close = s.close;
    const up = await fetch(`${base}/api/assets?name=thumb.png`, { method: "POST", headers: { "content-type": "image/png" }, body: new Uint8Array(png) });
    thumb = `${base}/api/assets/${((await up.json()) as { id: string }).id}`;
  }, 60_000);
  afterAll(async () => {
    await close?.();
    await rm(dataDir, { recursive: true, force: true });
  });

  const post = async (path: string, body: unknown) => {
    const res = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, data: (await res.json()) as any };
  };
  const jazz = async () => loadMenu(join(FIXTURES, "jazz-night", "menu.json"));

  it("uses the owner's own photo, finds no stock, and has the AI look at every page", async () => {
    const up = await fetch(`${base}/api/assets?name=stage.png`, { method: "POST", headers: { "content-type": "image/png" }, body: new Uint8Array(png) });
    const mine = (await up.json()) as { id: string };
    model.queue("critique", { issues: [{ nodeId: null, category: "photo", severity: "major", problem: "The photo is cropped to a thin strip.", suggestion: "Give it more height." }] });
    model.queue("fix", { actions: [], unresolved: [] });
    searched.length = 0;
    const made = await post("/api/projects", { menu: await jazz(), formats: ["a4"], style: "editorial-warm", pictures: { mode: "own", assets: [mine.id] } });
    expect(made.status).toBe(200);
    expect(made.data.project.scenes.a4.assets.hero.src).toBe(`upload:${mine.id}`);
    expect(searched).toEqual([]);
    // The page review ran on the real photo, and what it could not fix is an issue for the owner.
    expect(made.data.issues.a4).toContainEqual(expect.objectContaining({ kind: "design", detail: "The photo is cropped to a thin strip. Give it more height." }));
    expect(made.data.notes).toContain("The AI looked at every page: 1 thing to look at is listed under issues");
    expect(made.data.canUndo).toBe(false);
  }, 120_000);

  it("lays out without a photo when asked, refuses own pictures with none given, and needs an image model to generate", async () => {
    const none = await post("/api/projects", { menu: await jazz(), formats: ["a4"], style: "editorial-warm", pictures: { mode: "none" }, review: false });
    expect(none.status).toBe(200);
    expect(none.data.project.scenes.a4.assets.hero).toBeUndefined();
    expect((await post("/api/projects", { menu: await jazz(), formats: ["a4"], style: "editorial-warm", pictures: { mode: "own", assets: [] } })).status).toBe(400);
    const drawn = await post("/api/projects", { menu: await jazz(), formats: ["a4"], style: "editorial-warm", pictures: { mode: "generate" }, review: false });
    expect(drawn.status).toBe(503);
    expect(drawn.data.error).toMatch(/CLOUDFLARE_ACCOUNT_ID/);
  }, 120_000);

  it("lays out without a photo when no stock picture passes the AI's look, instead of printing a placeholder", async () => {
    model.queue("critique", { pictures: [{ n: 1, shows: "a crowd", problems: ["people"], fit: 3 }] }, { pictures: [{ n: 1, shows: "a crowd", problems: ["people"], fit: 3 }] });
    const made = await post("/api/projects", { menu: await jazz(), formats: ["a4"], style: "editorial-warm", pictures: { mode: "stock" }, review: false, picture: "jazz stage lights" });
    expect(made.status).toBe(200);
    expect(made.data.project.scenes.a4.assets.hero).toBeUndefined();
    expect(made.data.notes[0]).toMatch(/No stock photo for "jazz stage lights" passed the AI's look \(of 2 it looked at, 2 showed people\), so the design has no photo/);
  }, 120_000);
});

describe("drawing pictures within the day's allowance", () => {
  it("counts the pictures drawn each day, remembers it, and stops asking once the allowance is used up", async () => {
    let calls = 0;
    let spent = false;
    const inner: ImageGenerator = {
      generate: async () => {
        calls++;
        if (spent) throw new AssetError("used up", 429);
        return { data: new Uint8Array(png), mime: "image/png" };
      },
    };
    let now = new Date("2026-12-12T10:00:00Z");
    const file = join(dir, "generation.json");
    const g = new MeteredImageGenerator(inner, file, 100, () => now);
    await g.generate("lamps", "1:1");
    await g.generate("lamps", "1:1");
    expect(await g.usage()).toEqual({ used: 2, perDay: 100, exhausted: false, resetsAt: "2026-12-13T00:00:00.000Z" });
    // A restart reads the day's count back.
    expect((await new MeteredImageGenerator(inner, file, 100, () => now).usage()).used).toBe(2);
    spent = true;
    await expect(g.generate("lamps", "1:1")).rejects.toMatchObject({ status: 429 });
    await expect(g.generate("lamps", "1:1")).rejects.toThrow(/used up; it comes back at midnight UTC/);
    expect(calls).toBe(3);
    // A new day starts afresh.
    spent = false;
    now = new Date("2026-12-13T00:05:00Z");
    await g.generate("lamps", "1:1");
    expect(await g.usage()).toMatchObject({ used: 1, exhausted: false });
  });

  it("draws versions at once, has the AI look at them together, redraws only what failed, and draws nothing twice", async () => {
    const own = new AssetStore(join(dir, "draw-assets"));
    const { menu, scenes } = await scenesFor("diwali-sale", ["instagram-post"]);
    const prompts: string[] = [];
    const generator: ImageGenerator = { generate: async (prompt) => (prompts.push(prompt), { data: new Uint8Array(png), mime: "image/png" }) };
    const model = new ScriptedModel({
      critique: [
        { pictures: [{ n: 1, shows: "lamps", problems: [], fit: 5 }, { n: 2, shows: "a hand holding a lamp", problems: ["people"], fit: 4 }] },
        { pictures: [{ n: 1, shows: "lamps on steps", problems: [], fit: 4 }] },
      ],
    });
    const palette = { paper: "#fff", ink: "#000", accent: "#c00" };
    const drawn = await drawPictures({ generator, store: own, menu, scenes, subject: "diwali oil lamps", palette, model, count: 2 });
    expect(drawn.records).toHaveLength(2);
    expect(drawn.attempts).toEqual([{ shows: "a hand holding a lamp", problems: ["people"] }]);
    // Two drawn together, then one more without what was wrong.
    expect(prompts).toHaveLength(3);
    expect(prompts[2]).toContain("Avoid: any person, face or hand.");
    // The same subject, colours and shape again: what was drawn is used, nothing is drawn.
    const again = await generatePicture({ generator, store: own, menu, scenes, subject: "Diwali  oil lamps", palette, model, reuse: true });
    expect(again.reused).toBe(true);
    expect(drawn.records.map((r) => r.id)).toContain(again.record!.id);
    expect(prompts).toHaveLength(3);
    // Another accent is another picture.
    expect((await generatePicture({ generator, store: own, menu, scenes, subject: "diwali oil lamps", palette: { ...palette, accent: "#00c" }, reuse: true })).reused).toBeUndefined();
  }, 120_000);
});

describe("when stock or the allowance runs out", () => {
  let base: string;
  let close: () => Promise<void>;
  let dataDir: string;
  const model = new ScriptedModel({ critique: [], fix: [] });
  let spent = false;
  let thumb = "";
  let drawnCount = 0;

  beforeAll(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "mkimg-pic-draw-"));
    const lib = new StockLibrary([
      {
        source: "pixabay",
        search: async () => [{ id: "pixabay-4", title: "jazz stage lights", thumbnail: thumb, licence: "x", attribution: "a", source: "pixabay" as const, width: 5000, height: 3000 }],
        import: async (s) => s.put(png, { source: "stock", licence: "stock", title: "Stage" }),
      },
    ]);
    const inner: ImageGenerator = {
      generate: async () => {
        if (spent) throw new AssetError("used up", 429);
        drawnCount++;
        return { data: new Uint8Array(png), mime: "image/png" };
      },
    };
    const imageGenerator = new MeteredImageGenerator(inner, join(dataDir, "generation.json"));
    const s = await startServer(0, { dataDir, fixturesDir: FIXTURES, stock: lib, model, imageGenerator });
    const address = s.server.address();
    base = `http://localhost:${typeof address === "object" && address ? address.port : 0}`;
    close = s.close;
    const up = await fetch(`${base}/api/assets?name=thumb.png`, { method: "POST", headers: { "content-type": "image/png" }, body: new Uint8Array(png) });
    thumb = `${base}/api/assets/${((await up.json()) as { id: string }).id}`;
  }, 60_000);
  afterAll(async () => {
    await close?.();
    await rm(dataDir, { recursive: true, force: true });
  });

  const post = async (path: string, body: unknown) => {
    const res = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, data: (await res.json()) as any };
  };
  const jazz = async () => loadMenu(join(FIXTURES, "jazz-night", "menu.json"));
  const crowd = { pictures: [{ n: 1, shows: "a crowd", problems: ["people"], fit: 3 }] };

  it("draws a picture when no stock photo passes the AI's look", async () => {
    model.queue("critique", crowd, crowd, { pictures: [{ n: 1, shows: "a lit stage", problems: [], fit: 5 }] });
    const made = await post("/api/projects", { menu: await jazz(), formats: ["a4"], style: "editorial-warm", pictures: { mode: "stock" }, review: false, picture: "jazz stage lights" });
    expect(made.status).toBe(200);
    expect(made.data.project.scenes.a4.assets.hero).toMatchObject({ licence: "generated" });
    expect(made.data.notes[0]).toBe('No stock photo for "jazz stage lights" passed the AI\'s look (of 2 it looked at, 2 showed people), so the AI drew one instead and checked it; it is marked as generated in credits.txt. Change it in the photo panel');
    expect(drawnCount).toBe(1);
  }, 120_000);

  it("draws versions to choose from in the editor, and says how many are left today", async () => {
    const made = await post("/api/projects", { menu: await jazz(), formats: ["a4"], style: "editorial-warm", pictures: { mode: "none" }, review: false });
    model.queue("critique", { pictures: [{ n: 1, shows: "a lit stage", problems: [], fit: 5 }, { n: 2, shows: "a microphone", problems: [], fit: 4 }] });
    const drawn = await post(`/api/projects/${made.data.project.id}/pictures/draw`, { subject: "a microphone on a lit stage", count: 2 });
    expect(drawn.status).toBe(200);
    expect(drawn.data.pictures).toHaveLength(2);
    expect(drawn.data.pictures[0].asset.licence).toBe("generated");
    expect(drawn.data.usage).toMatchObject({ used: 3, perDay: 100, exhausted: false });
    expect((await post(`/api/projects/${made.data.project.id}/pictures/draw`, { subject: "a smiling chef" })).status).toBe(400);
  }, 120_000);

  it("finds a stock photo instead when today's allowance is used up", async () => {
    spent = true;
    model.queue("critique", { pictures: [{ n: 1, shows: "stage lights", problems: [], fit: 5 }] });
    const made = await post("/api/projects", { menu: await jazz(), formats: ["a4"], style: "editorial-warm", pictures: { mode: "generate" }, review: false, picture: "a trumpet on a chair" });
    expect(made.status).toBe(200);
    expect(made.data.project.scenes.a4.assets.hero).toMatchObject({ licence: "stock" });
    expect(made.data.notes[0]).toMatch(/^Today's free image allowance is used up, so a stock photo found for/);
    const meta = (await (await fetch(`${base}/api/meta`)).json()) as any;
    expect(meta.imageUsage.exhausted).toBe(true);
  }, 120_000);
});
