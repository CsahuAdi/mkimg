import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Browser } from "playwright";
import * as z from "zod";
import { STYLE_IDS } from "../brief/schema";
import { exportScene, type ExportFormat } from "../export/export";
import { fitScene } from "../fit/fitter";
import { applySceneOps, editMenu, editScene, EditRejected } from "../patch/apply";
import { Id, type ContentKind, type MenuDocument, type PatchOp, type Scene } from "../schema";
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
        const scenes = action.type === "set-block-url" ? this.followLink(p, action.block, action.url) : p.scenes;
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

  private sceneOf(format: string): Scene {
    const scene = this.project.scenes[format];
    if (!scene) throw new EditRejected(`This project has no ${format}`);
    return scene;
  }

  /** Fits the given formats again, in parallel: each has its own page. */
  private async fitAll(p: Project, formats: string[]): Promise<Project> {
    const scenes = { ...p.scenes };
    const issues = { ...p.issues };
    await Promise.all(
      formats.map(async (format) => {
        const scene = scenes[format]!;
        const style = getStyle(scene.style.id);
        const fit = await fitScene(this.browser, { menu: p.menu, scene, style }, { fullCheck: false });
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

/** Every format, print-ready: PDF and PNG for print sizes, PNG for screens. */
export async function exportProject(browser: Browser, p: Project, outDir: string): Promise<{ format: string; files: string[]; issues: number }[]> {
  return Promise.all(
    p.formats.map(async (format) => {
      const scene = p.scenes[format]!;
      const formats: ExportFormat[] = scene.canvas.unit === "mm" ? ["pdf", "png"] : ["png"];
      const { files, report } = await exportScene(browser, { menu: p.menu, scene, style: getStyle(scene.style.id) }, { outDir, basename: format, formats });
      return { format, files: formats.map((f) => files[f]!).filter(Boolean), issues: report.issues.length };
    }),
  );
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
    return Project.parse(JSON.parse(await readFile(join(this.dir, `${id}.json`), "utf8")));
  }

  async save(p: Project): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const file = join(this.dir, `${p.id}.json`);
    await writeFile(`${file}.tmp`, JSON.stringify(p));
    await rename(`${file}.tmp`, file);
  }
}
