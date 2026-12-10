import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8, unzipSync, zipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer } from "../src/server/server";

let base: string;
let close: () => Promise<void>;
let dataDir: string;

beforeAll(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "menu-studio-test-"));
  const s = await startServer(0, { dataDir, fixturesDir: join(import.meta.dirname, "..", "fixtures") });
  const address = s.server.address();
  base = `http://localhost:${typeof address === "object" && address ? address.port : 0}`;
  close = s.close;
}, 60_000);
afterAll(async () => {
  await close?.();
  await rm(dataDir, { recursive: true, force: true });
});

const post = async (path: string, body: unknown) => {
  const res = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, data: (await res.json()) as any };
};

describe("editor API", () => {
  it("makes a project, changes a price, undoes it, and exports every format as one zip", async () => {
    const started = performance.now();
    const created = await post("/api/projects/sample", { fixture: "spice-route", formats: ["a4", "table-tent", "instagram-post"] });
    expect(created.status).toBe(200);
    const id = created.data.project.id as string;
    expect(Object.keys(created.data.project.scenes)).toEqual(["a4", "table-tent", "instagram-post"]);

    const priced = await post(`/api/projects/${id}/actions`, { type: "set-price", item: "butter-chicken", amount: 450 });
    expect(priced.status).toBe(200);
    expect(priced.data.project.menu.items["butter-chicken"].prices[0].amount).toBe(450);
    expect(priced.data.refit).toEqual(["a4", "table-tent", "instagram-post"]);
    expect(priced.data.canUndo).toBe(true);

    const res = await fetch(`${base}/api/projects/${id}/export.zip`);
    expect(res.headers.get("content-type")).toBe("application/zip");
    const files = Object.keys(unzipSync(new Uint8Array(await res.arrayBuffer()))).sort();
    expect(files).toEqual(["a4.pdf", "a4.png", "instagram-post.png", "table-tent.pdf", "table-tent.png"]);
    // The Phase 3 gate gives an owner two minutes for this; the machine's share is a few seconds.
    expect(performance.now() - started).toBeLessThan(30_000);

    // Saved to disk, and listed.
    const saved = JSON.parse(await readFile(join(dataDir, `${id}.json`), "utf8"));
    expect(saved.menu.items["butter-chicken"].prices[0].amount).toBe(450);
    const list = (await (await fetch(`${base}/api/projects`)).json()) as { projects: { id: string }[] };
    expect(list.projects.map((p) => p.id)).toContain(id);

    const undone = await post(`/api/projects/${id}/actions`, { type: "undo" });
    expect(undone.data.project.menu.items["butter-chicken"].prices[0].amount).toBe(420);
    expect(undone.data.canRedo).toBe(true);
  }, 120_000);

  it("previews a menu fitted in every style", async () => {
    const menu = JSON.parse(await readFile(join(import.meta.dirname, "..", "fixtures", "corner-kettle", "menu.json"), "utf8"));
    const { status, data } = await post("/api/previews", { menu, format: "a4" });
    expect(status).toBe(200);
    expect(Object.keys(data.scenes)).toEqual(["editorial-warm", "street-bold", "clean-modern"]);
    for (const scene of Object.values(data.scenes) as { canvas: { typeScale: number } }[]) expect(scene.canvas.typeScale).toBeGreaterThan(1);
  }, 60_000);

  it("answers bad requests with what is wrong", async () => {
    expect((await post("/api/projects/nope/actions", { type: "undo" })).status).toBe(404);
    const created = await post("/api/projects/sample", { fixture: "corner-kettle", formats: ["a5"] });
    const id = created.data.project.id as string;
    const bad = await post(`/api/projects/${id}/actions`, { type: "set-price", item: "nope", amount: 1 });
    expect(bad).toMatchObject({ status: 400, data: { error: 'No dish "nope"' } });
    expect((await post(`/api/projects/${id}/actions`, { type: "explode" })).status).toBe(400);
    // Without a model, reading a pasted menu says how to set one up.
    const brief = await post("/api/brief", { text: "Dal 120" });
    expect(brief.status).toBe(503);
    expect(brief.data.error).toMatch(/GEMINI_API_KEY/);
  }, 60_000);
});

describe("images", () => {
  it("uploads a photo, serves it back, and puts it behind a design", async () => {
    // A real PNG: the export of a sample, so no image file is needed in the repo.
    const created = await post("/api/projects/sample", { fixture: "diwali-sale", formats: ["instagram-post"] });
    const id = created.data.project.id as string;
    const zip = unzipSync(new Uint8Array(await (await fetch(`${base}/api/projects/${id}/export.zip`)).arrayBuffer()));
    const png = zip["instagram-post.png"]!;

    const notImage = await fetch(`${base}/api/assets`, { method: "POST", body: "hello" });
    expect(notImage.status).toBe(415);
    const up = await fetch(`${base}/api/assets?name=shopfront.png`, { method: "POST", headers: { "content-type": "image/png" }, body: png });
    expect(up.status).toBe(200);
    const record = (await up.json()) as { id: string; title: string; width: number; asset: { src: string } };
    expect(record).toMatchObject({ title: "shopfront", width: 2160, asset: { src: `upload:${record.id}` } });
    const served = await fetch(`${base}/api/assets/${record.id}`);
    expect(served.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await served.arrayBuffer()).length).toBe(png.length);
    const list = (await (await fetch(`${base}/api/assets`)).json()) as { assets: { id: string }[] };
    expect(list.assets.map((a) => a.id)).toContain(record.id);

    const bg = await post(`/api/projects/${id}/actions`, { type: "set-background", asset: record.asset });
    expect(bg.status).toBe(200);
    expect(bg.data.project.scenes["instagram-post"].assets.background.src).toBe(`upload:${record.id}`);
    // The owner's own photo needs no credit, so the zip has none.
    const after = Object.keys(unzipSync(new Uint8Array(await (await fetch(`${base}/api/projects/${id}/export.zip`)).arrayBuffer())));
    expect(after).not.toContain("credits.txt");
    expect(after).toContain("instagram-post.png");
  }, 120_000);

  it("reads a Word file as text to check, and says what a photo needs", async () => {
    const xml = `<w:document xmlns:w="w"><w:body><w:p><w:r><w:t>Chai</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>20</w:t></w:r></w:p></w:body></w:document>`;
    const docx = zipSync({ "word/document.xml": strToU8(xml) });
    const res = await fetch(`${base}/api/brief/document?name=menu.docx`, { method: "POST", body: docx });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ text: "Chai\t20", via: "docx" });
    const created = await post("/api/projects/sample", { fixture: "jazz-night", formats: ["instagram-post"] });
    const png = unzipSync(new Uint8Array(await (await fetch(`${base}/api/projects/${created.data.project.id}/export.zip`)).arrayBuffer()))["instagram-post.png"]!;
    const photo = await fetch(`${base}/api/brief/document?name=menu.png`, { method: "POST", body: png });
    expect(photo.status).toBe(503);
    expect(((await photo.json()) as { error: string }).error).toMatch(/Gemini key/);
    const old = await fetch(`${base}/api/brief/document?name=menu.doc`, { method: "POST", body: new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0]) });
    expect(old.status).toBe(415);
  }, 60_000);

  it("offers patterns, and says plainly when no image model is set up", async () => {
    const meta = (await (await fetch(`${base}/api/meta`)).json()) as { patterns: { id: string }[]; imageGeneration: boolean };
    expect(meta.patterns.map((p) => p.id)).toContain("arches");
    expect(meta.imageGeneration).toBe(false);
    const gen = await post("/api/generate", { prompt: "warm plaster", project: "x" });
    expect(gen.status).toBe(503);
    expect(gen.data.error).toMatch(/patterns still work/);
  });
});
