import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { basename, extname, join, normalize } from "node:path";
import { zipSync } from "fflate";
import type { Browser } from "playwright";
import * as z from "zod";
import { parseBrief } from "../brief/parser";
import { DocumentError, MAX_DOCUMENT_BYTES, readDocument } from "../brief/documents";
import { SearchError, type SearchTool } from "../brief/search";
import { STYLE_IDS, type Brief } from "../brief/schema";
import { FORMAT_IDS, FORMATS } from "../compose/formats";
import { launchBrowser } from "../export/export";
import { embeddedFontCss } from "../fonts/embed";
import { isCredentialsError, isQuotaExhausted, SIGN_IN_HELP, type StructuredModel } from "../llm/model";
import { EditRejected } from "../patch/apply";
import { composeFromBrief } from "../pipeline";
import { planScene } from "../plan/planner";
import { CONTENT_KINDS, MenuDocument, type Scene } from "../schema";
import { getStyle, styles } from "../styles";
import { EditorAction, exportProject, newProject, openIssues, ProjectEditor, ProjectStore } from "../project/editor";
import { ContentAction, contentOps, SourcePage, type ProjectIssue, type ProjectSource } from "../project/project";
import { askForChange, type EditResult } from "../project/ask";
import { focusOf } from "../project/focus";
import { editMenu } from "../patch/apply";
import { loadMenu } from "../fixtures/load";
import { KINDS, kindOf } from "../kinds";
import { AssetError, AssetStore, MAX_ASSET_BYTES, sceneAsset, sniffImage } from "../assets/store";
import { openverse, StockLibrary, type StockFetch } from "../assets/stock";
import { choosePicture, fallbackSubject, namesOwnItem } from "../assets/pictures";
import { generateBackground, type ImageGenerator } from "../assets/generate";
import { PATTERN_IDS, PATTERN_NAMES } from "../assets/patterns";

/** Sample designs the home screen offers, one or more per kind, so the app can be tried with no AI. */
const SAMPLES = ["spice-route", "corner-kettle", "tandoor-lane", "glow-salon", "diwali-sale", "jazz-night", "new-hours", "exam-results", "festive-sales", "vaccine-camp", "annapurna"] as const;

export interface ServerOptions {
  /** Where projects are kept. */
  dataDir: string;
  /** The built editor app to serve at /, if any. */
  appDir?: string;
  /** Reads briefs and, when asked, plans and reviews layouts. Without one, only sample projects can be made. */
  model?: StructuredModel;
  fixturesDir?: string;
  browser?: Browser;
  /** The image library: uploads, stock copies and generated backgrounds. Defaults to "assets" inside dataDir. */
  assetsDir?: string;
  /** Draws background images. Without one, backgrounds are the code-drawn patterns. */
  imageGenerator?: ImageGenerator;
  /** Looks up public facts the owner asks to show but does not give. Without one, the brief asks for them. */
  search?: SearchTool;
  /** Stands in for the network in stock searches (tests). */
  stockFetch?: StockFetch;
  /**
   * Stock libraries for the photo panel, and for the photo every new design opens with. Without it the
   * panel searches Openverse and new designs keep their photo placeholder.
   */
  stock?: StockLibrary;
  /** The address to listen on; every interface when left out, so other devices on the network can open it. */
  host?: string;
}

/** The aspect ratios an image model draws, and the one nearest a canvas. */
const ASPECTS = { "1:1": 1, "4:5": 0.8, "3:4": 0.75, "9:16": 0.5625, "16:9": 16 / 9 } as const;
const nearestAspect = (ratio: number) => (Object.entries(ASPECTS) as [keyof typeof ASPECTS, number][]).sort((a, b) => Math.abs(Math.log(a[1] / ratio)) - Math.abs(Math.log(b[1] / ratio)))[0]![0];

const AskBody = z.object({
  request: z.string().trim().min(1).max(2_000),
  /** What is selected on the canvas: "this" in the request. */
  focus: z.object({ format: z.string().min(1), node: z.string().min(1) }).optional(),
});

/** What an asked-for change tells the owner, or why it could not be made. */
function asked(result: EditResult<unknown>) {
  if (result.applied === undefined && result.changes.length === 0 && !result.reply) {
    const last = result.attempts.at(-1)?.errors ?? [];
    throw new HttpError(422, `That change could not be made as asked${last[0] ? ` (${last[0]})` : ""}. Try saying it another way, or make it in the panel.`);
  }
  return { changes: result.changes, reply: result.reply, written: result.written, searched: result.searched ?? [], found: (result.found ?? []).map((p) => ({ title: p.title, url: p.url })) };
}

/** Words the AI wrote are pointed out, so they are read before anything is published. */
const writtenNote = (result: EditResult<unknown>) => (result.written.length ? [`Written by AI, not copied from you: ${result.written.join(", ")}. Read it before you publish.`] : []);

const CreateProject = z.object({
  menu: MenuDocument,
  formats: z.array(z.enum(FORMAT_IDS)).min(1),
  style: z.enum(STYLE_IDS),
  menuUrl: z.url().optional(),
  accentColor: z.string().optional(),
  /** What the photo should show, as a stock search (the brief's picture). */
  picture: z.string().trim().max(100).optional(),
  /** What the content was read from, kept so later changes can be checked against it. */
  source: z.object({ text: z.string().max(20_000).default(""), pages: z.array(SourcePage).max(20).default([]), requests: z.array(z.string().max(2_000)).max(50).default([]) }).optional(),
  /** Plan and review the layouts with the model (several requests per format) instead of the rules. */
  ai: z.boolean().default(false),
});

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json" };

/** The editor's API: onboarding, projects, actions, fonts for the in-browser preview, and export. */
export async function startServer(port: number, options: ServerOptions) {
  const browser = options.browser ?? (await launchBrowser());
  const store = new ProjectStore(options.dataDir);
  const assets = new AssetStore(options.assetsDir ?? join(options.dataDir, "assets"));
  const stock = options.stock ?? new StockLibrary([openverse(options.stockFetch ? { fetch: options.stockFetch } : {})]);
  const editors = new Map<string, ProjectEditor>();
  const fontCache = new Map<string, string>();

  const editorFor = async (id: string) => {
    let e = editors.get(id);
    if (!e) {
      const project = await store.get(id).catch(() => {
        throw new HttpError(404, `No project "${id}"`);
      });
      e = new ProjectEditor(browser, project, (p) => store.save(p), assets);
      editors.set(id, e);
    }
    return e;
  };
  const view = (e: ProjectEditor) => ({ project: e.project, issues: openIssues(e.project), canUndo: e.canUndo, canRedo: e.canRedo });

  // The samples on disk, each with its kind and title, for the home screen's gallery.
  let sampleList: { id: string; kind: string; title: string }[] | undefined;
  const samples = async () => {
    if (!options.fixturesDir) return [];
    sampleList ??= await Promise.all(
      SAMPLES.filter((f) => existsSync(join(options.fixturesDir!, f, "menu.json"))).map(async (id) => {
        const menu = await loadMenu(join(options.fixturesDir!, id, "menu.json"));
        return { id, kind: menu.kind, title: menu.title };
      }),
    );
    return sampleList;
  };
  const routes: [string, RegExp, (req: IncomingMessage, m: RegExpMatchArray, res: ServerResponse) => Promise<unknown>][] = [
    [
      "GET",
      /^\/api\/meta$/,
      async () => ({
        formats: FORMAT_IDS.map((id) => ({ id, name: FORMATS[id].name, unit: FORMATS[id].canvas.unit, role: FORMATS[id].role, maxPages: FORMATS[id].maxPages })),
        styles: Object.values(styles).map((s) => ({ id: s.id, name: s.name })),
        ai: Boolean(options.model),
        search: Boolean(options.search),
        imageGeneration: Boolean(options.imageGenerator),
        patterns: PATTERN_IDS.map((id) => ({ id, name: PATTERN_NAMES[id] })),
        kinds: CONTENT_KINDS.map((id) => ({ id, name: KINDS[id].name, layout: KINDS[id].layout, tagline: KINDS[id].tagline, example: KINDS[id].example, defaultFormats: KINDS[id].defaultFormats })),
        samples: await samples(),
      }),
    ],
    [
      "POST",
      /^\/api\/brief$/,
      async (req) => {
        if (!options.model) throw new HttpError(503, "No model is set up: add GEMINI_API_KEY to engine/.env");
        const { text, kind } = z.object({ text: z.string().trim().min(1).max(20_000), kind: z.enum(CONTENT_KINDS).optional() }).parse(await body(req));
        const result = await parseBrief(options.model, text, { ...(kind ? { kind } : {}), ...(options.search ? { search: options.search } : {}) });
        if (!result.brief) throw new HttpError(422, "That could not be read. Try pasting it as plain lines, one item, date or figure per line.");
        return { brief: { ...result.brief, input: text } };
      },
    ],
    [
      "POST",
      /^\/api\/brief\/document$/,
      async (req) => {
        // A file the owner already has, read to text for them to check before the brief is read from it.
        const name = (new URL(req.url!, "http://x").searchParams.get("name") ?? "").slice(0, 200);
        const data = await rawBody(req, MAX_DOCUMENT_BYTES);
        const read = await readDocument(data, name, options.model ? { model: options.model } : {});
        if (!read.photo) return read;
        // A photo with nothing to read is one to show: it goes to the library, for the photo slot.
        const record = await assets.put(data, { source: "upload", licence: "user-owned", title: name.replace(/\.[a-z0-9]+$/i, "") || "Photo" });
        return { ...read, notes: ["That looks like a photo to show, not text to read, so it is in your images. Add it from the photo panel once the design is made."], image: { ...record, asset: sceneAsset(record) } };
      },
    ],
    [
      "POST",
      /^\/api\/previews$/,
      async (req) => {
        // Pick a look: one format laid out and fitted in each style, by the rules (no model, under a second each).
        const { menu, format, menuUrl } = z.object({ menu: MenuDocument, format: z.enum(FORMAT_IDS), menuUrl: z.url().optional() }).parse(await body(req));
        const scenes: Record<string, Scene | null> = {};
        for (const style of STYLE_IDS) {
          const brief: Brief = { menu, formats: [format], style, styleFromOwner: true, tone: [], questions: [], assumptions: [], ...(menuUrl ? { menuUrl } : {}) };
          scenes[style] = (await planScene({ browser, brief, format })).scene ?? null;
        }
        return { scenes };
      },
    ],
    ["GET", /^\/api\/projects$/, async () => ({ projects: await store.list() })],
    [
      "POST",
      /^\/api\/projects$/,
      async (req) => {
        const args = CreateProject.parse(await body(req));
        if (args.ai && !options.model) throw new HttpError(503, "No model is set up for AI layouts");
        const brief: Brief = { menu: args.menu, formats: args.formats, style: args.style, styleFromOwner: true, tone: [], questions: [], assumptions: [], ...(args.menuUrl ? { menuUrl: args.menuUrl } : {}), ...(args.accentColor ? { accentColor: args.accentColor } : {}), ...(args.picture ? { picture: args.picture } : {}) };
        return create(brief, args.ai, args.source);
      },
    ],
    [
      "POST",
      /^\/api\/projects\/sample$/,
      async (req) => {
        const { fixture, formats: requested, style } = z
          .object({ fixture: z.enum(SAMPLES), formats: z.array(z.enum(FORMAT_IDS)).min(1).optional(), style: z.enum(STYLE_IDS).default("editorial-warm") })
          .parse(await body(req));
        if (!options.fixturesDir) throw new HttpError(404, "No samples here");
        const menu = await loadMenu(join(options.fixturesDir, fixture, "menu.json"));
        // A sample opens in the formats its kind is usually made in.
        const formats = requested ?? kindOf(menu).defaultFormats;
        // A poster's QR code points where its call to action does; a list's to its page online.
        const cta = Object.values(menu.blocks).find((b) => b.type === "cta" && b.url);
        const menuUrl = kindOf(menu).layout === "poster" ? (cta && "url" in cta ? cta.url : undefined) : "https://menu.example/" + fixture;
        return create({ menu, formats, style, styleFromOwner: true, tone: [], questions: [], assumptions: [], ...(menuUrl ? { menuUrl } : {}) }, false);
      },
    ],
    ["GET", /^\/api\/projects\/([\w-]+)$/, async (_req, m) => view(await editorFor(m[1]!))],
    [
      "POST",
      /^\/api\/projects\/([\w-]+)\/actions$/,
      async (req, m) => {
        const e = await editorFor(m[1]!);
        const action = EditorAction.parse(await body(req));
        const { refit, relaid, notes, ms } = await e.apply(action);
        return { ...view(e), refit, relaid, notes, ms: Math.round(ms) };
      },
    ],
    [
      "POST",
      /^\/api\/projects\/([\w-]+)\/ask$/,
      async (req, m) => {
        // A change asked for in words: made as one undo step, or not at all.
        if (!options.model) throw new HttpError(503, "No model is set up: add GEMINI_API_KEY to engine/.env");
        const { request, focus } = AskBody.parse(await body(req));
        const e = await editorFor(m[1]!);
        const p = e.project;
        const scene = focus ? p.scenes[focus.format] : undefined;
        const parts = scene && focus ? focusOf(scene, p.menu, focus.node) : [];
        const result = await askForChange(
          options.model,
          { menu: p.menu, formats: p.formats, style: p.style, scenes: p.scenes, source: p.source, ...(parts.length ? { focus: parts, focusFormat: focus!.format } : {}) },
          request,
          (actions, pages) => e.apply({ type: "batch", actions, author: "ai", source: { request, pages } }),
          options.search ? { search: options.search } : {},
        );
        const { refit = [], relaid = [], notes = [], ms = 0 } = result.applied ?? {};
        return { ...view(e), refit, relaid, notes: [...notes, ...result.notes, ...writtenNote(result)], ms: Math.round(ms), ...asked(result) };
      },
    ],
    [
      "POST",
      /^\/api\/brief\/ask$/,
      async (req) => {
        // The same, on the content the owner is still checking: no layouts yet, so content, formats and style.
        if (!options.model) throw new HttpError(503, "No model is set up: add GEMINI_API_KEY to engine/.env");
        const args = z
          .object({
            request: AskBody.shape.request,
            menu: MenuDocument,
            formats: z.array(z.enum(FORMAT_IDS)).min(1),
            style: z.enum(STYLE_IDS),
            input: z.string().max(20_000).default(""),
            sources: z.array(SourcePage).max(20).default([]),
            requests: z.array(z.string()).max(50).default([]),
          })
          .parse(await body(req));
        const ctx = { menu: args.menu, formats: args.formats, style: args.style, source: { text: args.input, pages: args.sources, requests: args.requests } };
        const result = await askForChange(options.model, ctx, args.request, async (actions, pages) => {
          let { menu, formats, style } = args;
          for (const a of actions) {
            if (ContentAction.safeParse(a).success) menu = editMenu(menu, contentOps(menu, a as ContentAction), "ai");
            else if (a.type === "add-format") formats = formats.includes(a.format) ? formats : [...formats, a.format];
            else if (a.type === "remove-format") {
              if (formats.length === 1) throw new EditRejected("Keep at least one format");
              formats = formats.filter((f) => f !== a.format);
            } else if (a.type === "set-style") style = a.style;
            else throw new EditRejected(`${a.type} is chosen once the design is made`);
          }
          // Pages the change used join the brief's sources, as they would a project's.
          const known = new Set(args.sources.map((s) => s.url));
          return { menu, formats, style, sources: [...args.sources, ...pages.filter((pg) => !known.has(pg.url))] };
        }, options.search ? { search: options.search } : {});
        return {
          ...(result.applied ?? { menu: args.menu, formats: args.formats, style: args.style, sources: args.sources }),
          requests: result.applied ? [...args.requests, args.request] : args.requests,
          notes: [...result.notes, ...writtenNote(result)],
          ...asked(result),
        };
      },
    ],
    [
      "GET",
      /^\/api\/projects\/([\w-]+)\/export\.zip$/,
      async (_req, m, res) => {
        const e = await editorFor(m[1]!);
        const dir = await mkdtemp(join(tmpdir(), "menu-export-"));
        try {
          const results = await exportProject(browser, e.project, dir, assets);
          const files: Record<string, [Uint8Array, { level: 0 }]> = {};
          for (const r of results) for (const f of r.files) files[basename(f)] = [await readFile(f), { level: 0 }];
          if (existsSync(join(dir, "credits.txt"))) files["credits.txt"] = [await readFile(join(dir, "credits.txt")), { level: 0 }];
          const zip = zipSync(files);
          res.writeHead(200, { "content-type": "application/zip", "content-disposition": `attachment; filename="${e.project.id}.zip"`, "content-length": zip.length });
          res.end(zip);
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
        return undefined;
      },
    ],
    ["GET", /^\/api\/assets$/, async () => ({ assets: (await assets.list()).map((record) => ({ ...record, asset: sceneAsset(record) })) })],
    [
      "POST",
      /^\/api\/assets$/,
      async (req) => {
        // An upload is the raw file; its name, if any, comes in the query.
        const data = await rawBody(req, MAX_ASSET_BYTES);
        if (!sniffImage(data)) throw new HttpError(415, "That file is not a JPEG, PNG, WebP or GIF image");
        const title = (new URL(req.url!, "http://x").searchParams.get("name") ?? "Upload").replace(/\.[a-z0-9]+$/i, "").slice(0, 200) || "Upload";
        const record = await assets.put(data, { source: "upload", licence: "user-owned", title });
        return { ...record, asset: sceneAsset(record) };
      },
    ],
    [
      "GET",
      /^\/api\/assets\/([a-z0-9-]+)$/,
      async (_req, m, res) => {
        const { record, data } = await assets.read(m[1]!).catch(() => {
          throw new HttpError(404, "No such image");
        });
        // Library images never change: an edit makes a new one.
        res.writeHead(200, { "content-type": record.mime, "content-length": data.length, "cache-control": "private, max-age=31536000, immutable" });
        res.end(data);
        return undefined;
      },
    ],
    [
      "GET",
      /^\/api\/stock$/,
      async (req) => {
        const q = new URL(req.url!, "http://x").searchParams;
        const aspect = z.enum(["wide", "tall", "square"]).optional().parse(q.get("aspect") ?? undefined);
        return { results: await stock.search(q.get("q") ?? "", aspect ? { aspect } : {}) };
      },
    ],
    [
      "POST",
      /^\/api\/stock\/import$/,
      async (req) => {
        const { id } = z.object({ id: z.string() }).parse(await body(req));
        const record = await stock.import(assets, id);
        return { ...record, asset: sceneAsset(record) };
      },
    ],
    [
      "POST",
      /^\/api\/generate$/,
      async (req) => {
        if (!options.imageGenerator) throw new HttpError(503, "No image model is set up. Code-drawn patterns still work; image backgrounds need GEMINI_API_KEY with image quota.");
        const { prompt, project } = z.object({ prompt: z.string().trim().min(1).max(500), project: z.string() }).parse(await body(req));
        const p = (await editorFor(project)).project;
        const style = getStyle(p.style);
        const first = p.scenes[p.formats[0]!]!;
        const palette = { ...style.palette, ...first.style.overrides };
        const record = await generateBackground(assets, options.imageGenerator, prompt, { paper: palette.paper, ink: palette.ink, accent: palette.accent }, nearestAspect(first.canvas.w / first.canvas.h));
        return { ...record, asset: sceneAsset(record) };
      },
    ],
    [
      "GET",
      /^\/api\/fonts\/([\w-]+)\.css$/,
      async (req, m, res) => {
        const devanagari = new URL(req.url!, "http://x").searchParams.has("devanagari");
        const key = `${m[1]}|${devanagari}`;
        let css = fontCache.get(key);
        if (!css) {
          css = embeddedFontCss(getStyle(m[1]!), devanagari ? "अ" : "");
          fontCache.set(key, css);
        }
        res.writeHead(200, { "content-type": "text/css", "cache-control": "public, max-age=86400" });
        res.end(css);
        return undefined;
      },
    ],
  ];

  async function create(brief: Brief, ai: boolean, source?: Partial<ProjectSource>) {
    const composed = await composeFromBrief({ browser, brief, model: options.model, planner: ai ? options.model : null, reviewer: ai ? options.model : null });
    const scenes: Record<string, Scene> = {};
    const issues: Record<string, ProjectIssue[]> = {};
    const failed: string[] = [];
    for (const s of composed.scenes) {
      if (!s.scene) {
        failed.push(s.format);
        continue;
      }
      scenes[s.format] = s.scene;
      issues[s.format] = s.issues.map((i) => ({ kind: i.kind, ...(i.nodeId ? { nodeId: i.nodeId } : {}), ...(i.itemId ? { itemId: i.itemId } : {}), detail: i.detail }));
    }
    if (Object.keys(scenes).length === 0) throw new HttpError(422, "No format could be laid out");
    const project = newProject({ menu: brief.menu, style: brief.style, scenes, issues, ...(source ? { source } : {}), picture: brief.picture && !namesOwnItem(brief.picture, brief.menu) ? brief.picture : fallbackSubject(brief.menu) });
    await store.save(project);
    const e = new ProjectEditor(browser, project, (p) => store.save(p), assets);
    editors.set(project.id, e);
    const notes = options.stock ? await startingPicture(e, project.picture) : [];
    return { ...view(e), failed, notes };
  }

  /** The photo a new design opens with, from stock, so nothing prints "Your photo here". */
  async function startingPicture(e: ProjectEditor, subject?: string): Promise<string[]> {
    const p = e.project;
    try {
      const chosen = await choosePicture({ stock: options.stock!, store: assets, menu: p.menu, scenes: p.scenes, ...(subject ? { subject } : {}) });
      if (!chosen) return [];
      await e.applyAtStart({ type: "set-photo", asset: sceneAsset(chosen.record) });
      return [`The photo is a stock picture found for "${chosen.subject}"${chosen.record.credit ? "; its credit goes in credits.txt on export" : ""}. Change it in the photo panel`];
    } catch {
      // Stock being down never stops a design: the placeholder stays.
      return [];
    }
  }

  const server = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    try {
      for (const [method, re, handler] of routes) {
        const m = path.match(re);
        if (m && req.method === method) {
          const out = await handler(req, m, res);
          if (out !== undefined) json(res, 200, out);
          return;
        }
      }
      if (path.startsWith("/api/")) throw new HttpError(404, "Not found");
      await serveApp(res, path, options.appDir);
    } catch (err) {
      if (res.headersSent) return void res.end();
      if (err instanceof HttpError || err instanceof AssetError || err instanceof DocumentError || err instanceof SearchError) json(res, err.status, { error: err.message });
      else if (err instanceof EditRejected) json(res, 400, { error: err.message, details: err.details });
      else if (err instanceof z.ZodError) json(res, 400, { error: "Bad request", details: err.issues });
      else if (isCredentialsError(err)) json(res, 401, { error: SIGN_IN_HELP });
      else if (isQuotaExhausted(err)) json(res, 429, { error: (err as Error).message });
      else {
        console.error(err);
        json(res, 500, { error: (err as Error).message });
      }
    }
  });
  // Composing with AI layouts can take minutes on the free tier.
  server.requestTimeout = 0;
  await new Promise<void>((resolve) => (options.host ? server.listen(port, options.host, resolve) : server.listen(port, resolve)));
  return {
    server,
    browser,
    close: async () => {
      await new Promise((r) => server.close(r));
      if (!options.browser) await browser.close();
    },
  };
}

async function body(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 2_000_000) throw new HttpError(413, "Request too large");
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new HttpError(400, "The request body is not JSON");
  }
}

/** A request body as bytes, for uploads. */
async function rawBody(req: IncomingMessage, limit: number): Promise<Uint8Array> {
  const declared = Number(req.headers["content-length"] ?? 0);
  if (declared > limit) throw new HttpError(413, `That file is over ${Math.round(limit / 1048576)} MB`);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new HttpError(413, `That file is over ${Math.round(limit / 1048576)} MB`);
    chunks.push(chunk as Buffer);
  }
  if (size === 0) throw new HttpError(400, "No file was sent");
  return new Uint8Array(Buffer.concat(chunks));
}

function json(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(data));
}

async function serveApp(res: ServerResponse, path: string, appDir?: string) {
  if (!appDir || !existsSync(appDir)) {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("The editor app is not built. Run `npm run build` in app/, or `npm run dev` there.");
    return;
  }
  const safe = normalize(path).replace(/^(\.\.[/\\])+/, "");
  let file = join(appDir, safe);
  if (!file.startsWith(appDir) || !existsSync(file) || extname(file) === "") file = join(appDir, "index.html");
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
  res.end(await readFile(file));
}
