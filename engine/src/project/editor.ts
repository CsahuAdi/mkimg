import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Browser } from "playwright";
import * as z from "zod";
import { STYLE_IDS } from "../brief/schema";
import { exportScene, type ExportFormat } from "../export/export";
import { fitScene } from "../fit/fitter";
import { applySceneOps, editMenu, editScene, EditRejected } from "../patch/apply";
import { FORMAT_IDS, FORMATS, formatId, type FormatId } from "../compose/formats";
import { planScene } from "../plan/planner";
import { Asset, Id, type ContentKind, type MenuDocument, type PatchOp, type Scene } from "../schema";
import { assetUrls, storeId, type AssetStore } from "../assets/store";
import type { RenderInput, RenderOptions } from "../renderer";
import { getStyle } from "../styles";
import { ContentAction, contentOps, issueKey, Project, type ProjectIssue } from "./project";

const Rect = z.object({ x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive() });

/** Edits to one format's layout, and project-wide ones. */
export const LayoutAction = z.discriminatedUnion("type", [
  /** The owner dragged or resized an element: it becomes Manual, and its position and size are theirs. */
  z.object({ type: z.literal("move-node"), format: z.string().min(1), node: Id, rect: Rect, snapped: z.array(z.string().min(1)).default([]) }),
  /** Reset to auto layout: hands position and size back to the layout. */
  z.object({ type: z.literal("reset-node"), format: z.string().min(1), node: Id }),
  /** Every format switches style; elements the owner placed stay where they are. */
  z.object({ type: z.literal("set-style"), style: z.enum(STYLE_IDS) }),
  /** The photo in every format that has a photo slot; null puts the placeholder back. */
  z.object({ type: z.literal("set-photo"), asset: Asset.nullable() }),
  /** Where the photo (or background) is cropped around: [x, y], 0 to 1 from the top left. */
  z.object({ type: z.literal("set-focal"), key: z.enum(["hero", "background"]), focal: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]) }),
  /** A background behind every page of every format, under a wash of the page colour; null removes it. */
  z.object({ type: z.literal("set-background"), asset: Asset.nullable(), wash: z.number().min(0).max(0.95).optional() }),
  /** A poster runs across this many pages (a carousel, slides, both sides): laid out again from its content. */
  z.object({ type: z.literal("set-pages"), format: z.string().min(1), pages: z.int().min(1).max(10) }),
  z.object({ type: z.literal("dismiss-issue"), key: z.string().min(1) }),
  z.object({ type: z.literal("undo") }),
  z.object({ type: z.literal("redo") }),
]);
export type LayoutAction = z.infer<typeof LayoutAction>;

export const EditorAction = z.discriminatedUnion("type", [...ContentAction.options, ...LayoutAction.options]);
export type EditorAction = z.infer<typeof EditorAction>;

type Snapshot = Pick<Project, "menu" | "scenes" | "issues" | "style" | "dismissed">;

export interface ActionResult {
  project: Project;
  /** Formats that were fitted again. */
  refit: string[];
  ms: number;
}

const HAND_PLACED = ["position", "size"];
const UNDO_LIMIT = 100;

/**
 * One open project. Actions run one at a time; each is validated, applied as a patch with the
 * owner as author, and the formats it touches are fitted again so text still fits. Undo and redo
 * step through whole actions, fit included.
 */
export class ProjectEditor {
  private past: Snapshot[] = [];
  private future: Snapshot[] = [];
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly browser: Browser,
    public project: Project,
    private readonly save?: (project: Project) => Promise<void>,
    /** The image library: photos are checked and fitted against the real image, not a placeholder. */
    private readonly assets?: AssetStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  apply(action: EditorAction): Promise<ActionResult> {
    const run = this.queue.then(() => this.run(action));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async run(action: EditorAction): Promise<ActionResult> {
    const started = performance.now();
    const before = this.snapshot();
    let refit: string[] = [];
    const p = this.project;

    switch (action.type) {
      case "undo":
      case "redo": {
        const from = action.type === "undo" ? this.past : this.future;
        const to = action.type === "undo" ? this.future : this.past;
        const target = from.pop();
        if (!target) throw new EditRejected(`Nothing to ${action.type}`);
        to.push(before);
        await this.commit({ ...p, ...target });
        return { project: this.project, refit, ms: performance.now() - started };
      }
      case "dismiss-issue": {
        await this.commit({ ...p, dismissed: [...new Set([...p.dismissed, action.key])] }, before);
        return { project: this.project, refit, ms: performance.now() - started };
      }
      case "set-style": {
        const scenes = Object.fromEntries(
          Object.entries(p.scenes).map(([format, scene]) => [format, editScene(scene, [{ op: "replace", path: "/style/id", value: action.style }], "user", this.now())]),
        );
        refit = p.formats;
        const fitted = await this.fitAll({ ...p, style: action.style, scenes }, refit);
        await this.commit(fitted, before);
        break;
      }
      case "set-photo": {
        if (action.asset) await this.checkAsset(action.asset);
        const placeholder = { src: "placeholder:Your photo here", licence: "placeholder" as const, focal: [0.5, 0.5] as [number, number], ops: [] };
        const scenes = Object.fromEntries(
          Object.entries(p.scenes).map(([format, scene]) => {
            if (!scene.assets.hero) return [format, scene];
            return [format, editScene(scene, [{ op: "replace", path: "/assets/hero", value: action.asset ?? placeholder }], "user", this.now())];
          }),
        );
        if (!Object.values(p.scenes).some((s) => s.assets.hero)) throw new EditRejected("No format has a photo slot; choose a layout with a photo first");
        refit = p.formats;
        await this.commit(await this.fitAll({ ...p, scenes }, refit), before);
        break;
      }
      case "set-focal": {
        const scenes = Object.fromEntries(
          Object.entries(p.scenes).map(([format, scene]) => [format, scene.assets[action.key] ? editScene(scene, [{ op: "replace", path: `/assets/${action.key}/focal`, value: action.focal }], "user", this.now()) : scene]),
        );
        refit = p.formats;
        await this.commit(await this.fitAll({ ...p, scenes }, refit), before);
        break;
      }
      case "set-background": {
        if (action.asset) await this.checkAsset(action.asset);
        const asset = action.asset;
        const resolveAsset = asset ? await resolverFor(this.assets, [{ assets: { background: asset } } as unknown as Scene]) : undefined;
        const scenes = Object.fromEntries(
          await Promise.all(
            Object.entries(p.scenes).map(async ([format, scene]) => {
              // A fade the owner set is theirs; otherwise each format gets the lightest that keeps its text readable.
              const wash = !asset || action.wash !== undefined ? (action.wash ?? 0) : await settleWash(this.browser, { menu: p.menu, scene, style: getStyle(scene.style.id) }, asset, resolveAsset);
              return [format, editScene(scene, backgroundOps(scene, asset, wash), "user", this.now())] as const;
            }),
          ),
        );
        refit = p.formats;
        await this.commit(await this.fitAll({ ...p, scenes }, refit), before);
        break;
      }
      case "set-pages": {
        const scene = this.sceneOf(action.format);
        const format = action.format as FormatId;
        if (!FORMAT_IDS.includes(format)) throw new EditRejected(`Unknown format "${action.format}"`);
        if (action.pages > FORMATS[format].maxPages) throw new EditRejected(`${FORMATS[format].name} runs to at most ${FORMATS[format].maxPages} page(s)`);
        const qrUrl = Object.values(scene.nodes).find((n) => n.type === "qr")?.url;
        const { accent } = scene.style.overrides;
        const style = scene.style.id as (typeof STYLE_IDS)[number];
        const brief = { menu: p.menu, formats: p.formats as FormatId[], style, styleFromOwner: true, tone: [], questions: [], assumptions: [], ...(qrUrl ? { menuUrl: qrUrl } : {}), ...(accent ? { accentColor: accent } : {}) };
        const result = await planScene({ browser: this.browser, brief, format, pages: action.pages });
        if (!result.scene) throw new EditRejected(`No layout fits on ${action.pages} page(s)`);
        // The owner's photo and colours carry over; the layout is new.
        const hero = scene.assets.hero;
        let laidOut: Scene = { ...result.scene, style: scene.style, history: scene.history, ...(hero && result.scene.assets.hero ? { assets: { ...result.scene.assets, hero } } : {}) };
        // A background covers every page, the new ones too.
        const bg = Object.values(scene.nodes).find((n) => n.type === "image" && n.asset === "background");
        if (scene.assets.background && bg?.type === "image") laidOut = applySceneOps(laidOut, backgroundOps(laidOut, scene.assets.background, bg.wash ?? 0));
        refit = [action.format];
        const issues = { ...p.issues, [action.format]: result.issues.map((i) => ({ kind: i.kind, ...(i.nodeId ? { nodeId: i.nodeId } : {}), ...(i.itemId ? { itemId: i.itemId } : {}), detail: i.detail })) };
        await this.commit({ ...p, scenes: { ...p.scenes, [action.format]: laidOut }, issues }, before);
        break;
      }
      case "move-node":
      case "reset-node": {
        const scene = this.sceneOf(action.format);
        const ops = action.type === "move-node" ? moveOps(scene, action.node, action.rect, action.snapped) : resetOps(scene, action.node);
        const edited = editScene(scene, ops, "user", this.now());
        refit = [action.format];
        await this.commit(await this.fitAll({ ...p, scenes: { ...p.scenes, [action.format]: edited } }, refit), before);
        break;
      }
      default: {
        const menu = editMenu(p.menu, contentOps(p.menu, action), "user", this.now());
        refit = p.formats;
        const linked = action.type === "set-block-url" ? this.followLink(p, action.block, action.url) : p.scenes;
        // A figure split across pages that gained or lost rows is dealt out again.
        const scenes = Object.fromEntries(
          Object.entries(linked).map(([format, scene]) => {
            const ops = rangeOps(scene, menu);
            return [format, ops.length ? editScene(scene, ops, "ai", this.now()) : scene];
          }),
        );
        await this.commit(await this.fitAll({ ...p, menu, scenes }, refit), before);
      }
    }
    return { project: this.project, refit, ms: performance.now() - started };
  }

  /** QR codes that pointed at a call to action's old link point at the new one, or go with it. */
  private followLink(p: Project, blockId: string, url: string | null): Project["scenes"] {
    const block = p.menu.blocks[blockId];
    const old = block?.type === "cta" ? block.url : undefined;
    if (!old) return p.scenes;
    return Object.fromEntries(
      Object.entries(p.scenes).map(([format, scene]) => {
        const ops: PatchOp[] = Object.entries(scene.nodes)
          .filter(([, n]) => n.type === "qr" && n.url === old)
          .map(([id]) => (url ? { op: "replace" as const, path: `/nodes/${id}/url`, value: url } : { op: "remove" as const, path: `/nodes/${id}` }));
        return [format, ops.length ? editScene(scene, ops, "user", this.now()) : scene];
      }),
    );
  }

  /** A library image must exist before a design points at it. */
  private async checkAsset(asset: Asset): Promise<void> {
    const id = storeId(asset.src);
    if (id && this.assets) await this.assets.get(id).catch(() => {
      throw new EditRejected(`No image "${id}" in the library`);
    });
    if (!id && !asset.src.startsWith("pattern:") && !asset.src.startsWith("placeholder:")) throw new EditRejected("Images come from the library: upload one, or pick from stock");
  }

  private sceneOf(format: string): Scene {
    const scene = this.project.scenes[format];
    if (!scene) throw new EditRejected(`This project has no ${format}`);
    return scene;
  }

  /** Fits the given formats again, in parallel: each has its own page. */
  private async fitAll(p: Project, formats: string[]): Promise<Project> {
    const resolveAsset = await resolverFor(this.assets, Object.values(p.scenes));
    const scenes = { ...p.scenes };
    const issues = { ...p.issues };
    await Promise.all(
      formats.map(async (format) => {
        const scene = scenes[format]!;
        const style = getStyle(scene.style.id);
        const fit = await fitScene(this.browser, { menu: p.menu, scene, style }, { fullCheck: false, resolveAsset });
        scenes[format] = applySceneOps(scene, fit.ops);
        issues[format] = fit.issues.map((i) => ({ kind: i.kind, ...(i.nodeId ? { nodeId: i.nodeId } : {}), ...(i.itemId ? { itemId: i.itemId } : {}), detail: i.detail }));
      }),
    );
    return { ...p, scenes, issues };
  }

  private async commit(next: Project, before?: Snapshot): Promise<void> {
    const project = Project.parse({ ...next, updatedAt: this.now().toISOString() });
    if (before) {
      this.past.push(before);
      if (this.past.length > UNDO_LIMIT) this.past.shift();
      this.future = [];
    }
    this.project = project;
    await this.save?.(project);
  }

  private snapshot(): Snapshot {
    const { menu, scenes, issues, style, dismissed } = this.project;
    return structuredClone({ menu, scenes, issues, style, dismissed });
  }
}

function topLevel(scene: Scene, nodeId: string) {
  const node = scene.nodes[nodeId];
  if (!node) throw new EditRejected(`No element "${nodeId}" on the ${scene.format}`);
  const parent = Object.entries(scene.nodes).find(([, n]) => n.type === "group" && n.children.includes(nodeId));
  if (parent) throw new EditRejected(`"${nodeId}" is laid out by "${parent[0]}": move that instead`);
  return node;
}

function moveOps(scene: Scene, nodeId: string, rect: z.infer<typeof Rect>, snapped: string[]): PatchOp[] {
  const node = topLevel(scene, nodeId);
  const base = `/nodes/${nodeId}`;
  return [
    { op: "replace", path: `${base}/placement`, value: "manual" },
    // The grid slot stays, so Reset to auto layout can put the element back.
    { op: node.frame ? "replace" : "add", path: `${base}/frame`, value: { ...rect, rotation: node.frame?.rotation ?? 0 } },
    { op: "replace", path: `${base}/userSet`, value: [...new Set([...node.userSet, ...HAND_PLACED])] },
    { op: "replace", path: `${base}/snapped`, value: snapped },
  ];
}

function resetOps(scene: Scene, nodeId: string): PatchOp[] {
  const node = topLevel(scene, nodeId);
  if (node.placement === "auto") throw new EditRejected(`"${nodeId}" already follows the layout`);
  if (!node.slot) throw new EditRejected(`"${nodeId}" has no place in the layout to go back to`);
  const base = `/nodes/${nodeId}`;
  return [
    { op: "replace", path: `${base}/placement`, value: "auto" },
    ...(node.frame ? [{ op: "remove" as const, path: `${base}/frame` }] : []),
    { op: "replace", path: `${base}/userSet`, value: node.userSet.filter((p) => !HAND_PLACED.includes(p)) },
    { op: "replace", path: `${base}/snapped`, value: [] },
  ];
}

/** Starts a project from a composed menu: one scene per format, with what the checker found. */
export function newProject(args: { menu: MenuDocument; style: string; scenes: Record<string, Scene>; issues?: Record<string, ProjectIssue[]>; now?: Date }): Project {
  const now = (args.now ?? new Date()).toISOString();
  return Project.parse({
    version: 1,
    id: `${args.menu.id}-${Date.parse(now).toString(36)}`.slice(0, 64),
    name: args.menu.title,
    style: args.style,
    formats: Object.keys(args.scenes),
    menu: args.menu,
    scenes: args.scenes,
    issues: args.issues ?? {},
    dismissed: [],
    createdAt: now,
    updatedAt: now,
  });
}

/** Issues still to show: not dismissed. */
export function openIssues(p: Project): Record<string, (ProjectIssue & { key: string })[]> {
  return Object.fromEntries(
    Object.entries(p.issues).map(([format, list]) => [format, list.map((i) => ({ ...i, key: issueKey(format, i) })).filter((i) => !p.dismissed.includes(i.key))]),
  );
}

/** The library images a set of scenes uses, looked up ahead of rendering as data URLs. */
export async function resolverFor(store: AssetStore | undefined, scenes: Scene[]): Promise<RenderOptions["resolveAsset"]> {
  if (!store) return undefined;
  const urls = await assetUrls(store, scenes.flatMap((s) => Object.values(s.assets)));
  return (asset) => urls.get(asset.src) || undefined;
}

/**
 * Puts a background behind every page of a scene (or takes it away): a full-bleed image under
 * everything, with a wash of the page colour so text keeps its contrast.
 */
export function backgroundOps(scene: Scene, asset: Asset | null, wash: number): PatchOp[] {
  const ops: PatchOp[] = [];
  for (const [id, node] of Object.entries(scene.nodes)) if (node.type === "image" && node.asset === "background") ops.push({ op: "remove", path: `/nodes/${id}` });
  if (!asset) {
    if (scene.assets.background) ops.push({ op: "remove", path: "/assets/background" });
    return ops;
  }
  ops.push({ op: "add", path: "/assets/background", value: asset });
  const { cols, rows } = scene.canvas.grid;
  for (let page = 0; page < scene.pages; page++) {
    const id = page === 0 ? "bg" : `p${page + 1}-bg`;
    ops.push({
      op: "add",
      path: `/nodes/${id}`,
      value: { type: "image", asset: "background", alt: "", fit: "cover", slot: { col: [1, cols], row: [1, rows] }, bleed: "all", z: -10, page, ...(wash > 0 ? { wash } : {}), userSet: ["background"] },
    });
  }
  return ops;
}

/** The fades tried, lightest first, when a background goes behind text. */
const WASH_STEPS = [0, 0.3, 0.55, 0.75, 0.9];

/**
 * The lightest fade over a background under which every line of text keeps its contrast: a pattern
 * starts with none, a photo with most of one. The checks run over the real background.
 */
export async function settleWash(browser: Browser, input: RenderInput, asset: Asset, resolveAsset?: RenderOptions["resolveAsset"]): Promise<number> {
  const start = asset.src.startsWith("pattern:") ? 0 : 0.75;
  const steps = WASH_STEPS.filter((w) => w >= start);
  for (const wash of steps) {
    const scene = applySceneOps(input.scene, backgroundOps(input.scene, asset, wash));
    const fit = await fitScene(browser, { ...input, scene }, { fullCheck: true, ...(resolveAsset ? { resolveAsset } : {}) });
    if (!fit.issues.some((i) => i.kind === "low-contrast")) return wash;
  }
  return steps.at(-1)!;
}

/** The credits a design owes: stock photos that ask for one, and a note on generated images. */
export function credits(p: Project): string[] {
  const lines = new Set<string>();
  for (const scene of Object.values(p.scenes)) {
    for (const [key, a] of Object.entries(scene.assets)) {
      const what = key === "background" ? "Background" : "Photo";
      if (a.credit) lines.add(`${what}: ${a.credit}`);
      else if (a.licence === "generated") lines.add(`${what}: generated by an image model`);
    }
  }
  return [...lines];
}

/** Every format, print-ready: PDF and PNG for print sizes, PNG for screens. */
export async function exportProject(browser: Browser, p: Project, outDir: string, store?: AssetStore): Promise<{ format: string; files: string[]; issues: number }[]> {
  const resolveAsset = await resolverFor(store, Object.values(p.scenes));
  const owed = credits(p);
  if (owed.length) {
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, "credits.txt"), `Image credits, to print with the design or keep on file:\n\n${owed.join("\n")}\n`);
  }
  return Promise.all(
    p.formats.map(async (format) => {
      const scene = p.scenes[format]!;
      const formats: ExportFormat[] = scene.canvas.unit === "mm" ? ["pdf", "png"] : ["png"];
      const { files, report } = await exportScene(browser, { menu: p.menu, scene, style: getStyle(scene.style.id) }, { outDir, basename: format, formats, resolveAsset });
      const all = formats.flatMap((f) => (f === "png" ? (files.pngPages ?? []) : files[f] ? [files[f]!] : []));
      return { format, files: all, issues: report.issues.length };
    }),
  );
}

/**
 * A figure or a section split across pages keeps each page's share of its rows (or dishes) when they change: pages hold
 * what they held, cut to what is left, and the last takes any new rows. A page left with none of
 * them loses that piece. So the pages always show every row once.
 */
export function rangeOps(scene: Scene, menu: MenuDocument): PatchOp[] {
  const byBlock = new Map<string, { id: string; range: [number, number] }[]>();
  for (const [id, node] of Object.entries(scene.nodes)) {
    if ((node.type !== "chart" && node.type !== "steps" && node.type !== "table" && node.type !== "item-list") || !node.range) continue;
    const list = byBlock.get(node.bind) ?? [];
    list.push({ id, range: node.range });
    byBlock.set(node.bind, list);
  }
  const ops: PatchOp[] = [];
  const removed = new Set<string>();
  for (const [bind, pieces] of byBlock) {
    const section = /^(?:content|menu):\/sections\/(.+)$/.exec(bind)?.[1];
    const block = menu.blocks[bind.replace(/^(content|menu):\/blocks\//, "")];
    const n = section
      ? (menu.sections[section]?.order ?? []).filter((id) => menu.items[id]?.available).length
      : block?.type === "chart" || block?.type === "table"
        ? block.rows.length
        : block?.type === "steps"
          ? block.items.length
          : 0;
    pieces.sort((a, b) => a.range[0] - b.range[0]);
    let from = 0;
    pieces.forEach((piece, i) => {
      const to = i === pieces.length - 1 ? n : Math.min(n, from + (piece.range[1] - piece.range[0]));
      const path = `/nodes/${piece.id.replace(/~/g, "~0").replace(/\//g, "~1")}`;
      if (to <= from) {
        ops.push({ op: "remove", path });
        removed.add(piece.id);
      }
      else if (to - from === n) ops.push({ op: "remove", path: `${path}/range` });
      else if (from !== piece.range[0] || to !== piece.range[1]) ops.push({ op: "replace", path: `${path}/range`, value: [from, to] });
      from = Math.max(from, to);
    });
  }
  // A removed list leaves its column; a column left empty goes too.
  for (const [id, g] of Object.entries(scene.nodes)) {
    if (g.type !== "group" || !g.children.some((c) => removed.has(c))) continue;
    const children = g.children.filter((c) => !removed.has(c));
    const path = `/nodes/${id.replace(/~/g, "~0").replace(/\//g, "~1")}`;
    ops.push(children.length ? { op: "replace", path: `${path}/children`, value: children } : { op: "remove", path });
  }
  return ops;
}

/** A project saved before formats were renamed ("a4-menu" → "a4") opens under the current ids. */
function renameFormats(raw: Record<string, unknown>): Record<string, unknown> {
  const rekey = (o: unknown) => (o && typeof o === "object" ? Object.fromEntries(Object.entries(o).map(([k, v]) => [formatId(k), v])) : o);
  const scenes = rekey(raw.scenes) as Record<string, Record<string, unknown>> | undefined;
  for (const scene of Object.values(scenes ?? {})) if (typeof scene.format === "string") scene.format = formatId(scene.format);
  return {
    ...raw,
    ...(Array.isArray(raw.formats) ? { formats: raw.formats.map((f) => (typeof f === "string" ? formatId(f) : f)) } : {}),
    ...(scenes ? { scenes } : {}),
    ...(raw.issues ? { issues: rekey(raw.issues) } : {}),
  };
}

/** Projects as JSON files, one per project. Writes go through a temporary file so a crash never leaves half a project. */
export class ProjectStore {
  constructor(readonly dir: string) {}

  async list(): Promise<(Pick<Project, "id" | "name" | "formats" | "style" | "updatedAt"> & { kind: ContentKind })[]> {
    await mkdir(this.dir, { recursive: true });
    const files = (await readdir(this.dir)).filter((f) => f.endsWith(".json"));
    const projects = await Promise.all(files.map((f) => this.get(f.slice(0, -5)).catch(() => undefined)));
    return projects
      .filter((p): p is Project => Boolean(p))
      .map(({ id, name, formats, style, updatedAt, menu }) => ({ id, name, formats, style, updatedAt, kind: menu.kind }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async get(id: string): Promise<Project> {
    if (!Id.safeParse(id).success) throw new EditRejected(`Bad project id "${id}"`);
    return Project.parse(renameFormats(JSON.parse(await readFile(join(this.dir, `${id}.json`), "utf8"))));
  }

  async save(p: Project): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const file = join(this.dir, `${p.id}.json`);
    await writeFile(`${file}.tmp`, JSON.stringify(p));
    await rename(`${file}.tmp`, file);
  }
}
