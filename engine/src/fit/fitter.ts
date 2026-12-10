import type { Browser } from "playwright";
import { openScenePage, type Issue, type ScenePage } from "../export/export";
import type { RenderInput, RenderOptions } from "../renderer";
import { FORMATS } from "../compose/formats";
import { kindOf } from "../kinds";
import type { PatchOp, Scene } from "../schema";

/** Issues that mean the text is too big for its space. Bigger type only makes them worse. */
const TOO_BIG = new Set<Issue["kind"]>(["overflow", "price-wrapped", "qr-too-small"]);
/** Small print type is the opposite limit: it sets how far the fitter may shrink. */
const TOO_SMALL = new Set<Issue["kind"]>(["small-type"]);

export interface FitOptions {
  /**
   * Page-wide type scale range to search. Defaults to the format's base size up to the kind's
   * typeGrow times it (1.8 for lists, 1.5 for posters). Page-wide fitting only grows type: one node that
   * does not fit at the base is shrunk or reflowed on its own, so it cannot shrink the whole page.
   */
  scaleRange?: [number, number];
  /** How far one node may shrink below the page-wide size: the role's size range. */
  minTextScale?: number;
  /** How far leading may tighten before the fitter reflows. */
  minLeading?: number;
  /** The narrowest column worth reflowing a list into, in the canvas unit. */
  minColumnWidth?: number;
  /** The most the fitter may open up vertical spacing to fill the columns. 1 turns it off. */
  maxSpacing?: number;
  /**
   * Run the slower checks (glyphs, resolution, contrast) on the result. Default true; a caller
   * comparing several candidates can skip them and check only the one it keeps.
   */
  fullCheck?: boolean;
  /** Turns photos into image URLs, so contrast is checked against the real photo. */
  resolveAsset?: RenderOptions["resolveAsset"];
}

export interface FitResult {
  /** Patch operations that apply the fit to the scene. Empty when nothing changed. */
  ops: PatchOp[];
  /** Every issue the checks still find after fitting. Fit issues here could not be fixed and go to the user. */
  issues: Issue[];
  typeScale: number;
  spacing: number;
  /** What the fitter did, in order, for logs and the eval report. */
  log: string[];
}

interface NodeState {
  textScale?: number;
  leading?: number;
  columns?: number;
}

/**
 * Makes a scene's text fit its slots, measured with the real fonts in Chromium.
 *
 * In order: the largest page-wide type scale at which body text fits (so content fills
 * the page), then each sized title within its range, then for nodes that still fail:
 * shrink within the role's range, tighten leading, reflow into more columns, flag.
 * It never drops an item or a price, and never resizes text the user sized ("fontSize" in userSet).
 */
export async function fitScene(browser: Browser, input: RenderInput, options: FitOptions = {}): Promise<FitResult> {
  const { scene, style } = input;
  // Search from the format's own starting scale, not the scene's current one: a scene fitted
  // before (then edited or moved) must be able to come back down when its text has less room.
  const base = (FORMATS as Record<string, { baseScale: number } | undefined>)[scene.format]?.baseScale ?? scene.canvas.typeScale;
  const [lo, hi] = options.scaleRange ?? [base, base * kindOf(input.menu).typeGrow];
  const minTextScale = options.minTextScale ?? 0.85;
  const minLeading = options.minLeading ?? 0.9;
  const minColumnWidth = options.minColumnWidth ?? (scene.canvas.unit === "mm" ? 42 : 300);
  const maxSpacing = options.maxSpacing ?? 2;
  const log: string[] = [];

  const owner = topLevelOwners(scene);
  const locked = new Set(Object.entries(scene.nodes).filter(([, n]) => n.userSet.includes("fontSize")).map(([id]) => id));
  const sized = new Set(
    Object.entries(scene.nodes)
      .filter(([id, n]) => (n.type === "text" || n.type === "stat") && n.fit && owner.get(id) === id && !locked.has(id))
      .map(([id]) => id),
  );

  // The fitter owns textScale and leading on every node the user has not sized; it starts from scratch.
  const state = new Map<string, NodeState>();
  for (const [id, node] of Object.entries(scene.nodes)) {
    const s: NodeState = {};
    if (locked.has(id)) {
      s.textScale = node.textScale;
      s.leading = node.leading;
    }
    if (node.type === "item-list") s.columns = node.columns;
    state.set(id, s);
  }
  let scale = round(base);
  let spacing = 1;

  const sp = await openScenePage(browser, input, { resolveAsset: options.resolveAsset });
  try {
    const apply = () => applyState(sp, scale, spacing, state);
    const issuesOf = async (kinds: Set<Issue["kind"]>) => {
      await apply();
      return (await sp.measure()).issues.filter((i) => kinds.has(i.kind));
    };
    const targetOf = (issue: Issue) => (issue.nodeId ? (owner.get(issue.nodeId) ?? issue.nodeId) : "page");
    const isBody = (id: string) => !sized.has(id) && !locked.has(id);
    const failsFor = async (id: string, kinds = TOO_BIG) => (await issuesOf(kinds)).some((i) => targetOf(i) === id);
    // A stat's label is body text that grows with the page, so the page grows only while every stat
    // still fits at its smallest figure.
    const stats = new Set([...sized].filter((id) => scene.nodes[id]!.type === "stat"));
    for (const id of stats) state.get(id)!.textScale = 0.5;
    const holdsPage = (id: string) => isBody(id) || stats.has(id);
    const bodyFails = async (kinds: Set<Issue["kind"]>) => (await issuesOf(kinds)).some((i) => holdsPage(targetOf(i)));

    // 1. Fill: the largest page-wide scale at which all body text fits, but never below print size.
    const floor =
      (await smallest(lo, hi, async (s) => {
        scale = s;
        return !(await bodyFails(TOO_SMALL));
      })) ?? hi;
    scale = round(
      (await largest(floor, Math.max(floor, hi), async (s) => {
        scale = s;
        return !(await bodyFails(TOO_BIG));
      })) ?? floor,
    );
    log.push(`type scale ${scale} (searched ${round(floor)} to ${round(hi)})`);

    // 2. Titles and other sized text: the largest size inside their own fit range.
    for (const id of sized) {
      const node = scene.nodes[id]!;
      if ((node.type !== "text" && node.type !== "stat") || !node.fit) continue;
      // A stat's figure is set in the display role.
      const rolePt = style.roles[node.type === "text" ? node.role : "display"].sizePt * scale;
      // The CSS clamp() holds the size inside the fit range; textScale only has to reach its ends.
      const clampK = (v: number) => Math.min(2, Math.max(0.5, v));
      const kMin = clampK(node.fit.minPt / rolePt);
      const kMax = clampK(node.fit.maxPt / rolePt);
      const st = state.get(id)!;
      const k = await largest(Math.min(kMin, kMax), kMax, async (v) => {
        st.textScale = v;
        return !(await failsFor(id));
      });
      if (k !== undefined) {
        st.textScale = Math.abs(k - 1) < 0.005 ? undefined : round(k);
        log.push(`${id}: ${round(Math.min(Math.max(rolePt * k, node.fit.minPt), node.fit.maxPt))} pt`);
      } else {
        st.textScale = round(Math.min(kMin, kMax));
        await tightenLeading(id);
      }
    }

    // Stats read as a set: they share one size, the largest at which every one of them fits.
    const statIds = [...stats];
    if (statIds.length > 1) {
      const k = Math.min(...statIds.map((id) => state.get(id)!.textScale ?? 1));
      for (const id of statIds) state.get(id)!.textScale = Math.abs(k - 1) < 0.005 ? undefined : k;
      log.push(`stats share ${k}×`);
    }

    // 3. Nodes that still fail at the page-wide scale: shrink, tighten, reflow, else flag.
    const failing = [...new Set((await issuesOf(TOO_BIG)).map(targetOf))].filter((id) => state.has(id) && isBody(id));
    for (const id of failing) {
      const st = state.get(id)!;
      // When nothing fits, the attempt with the fewest problems is the one the user sees flagged.
      let best: { snapshot: NodeState; problems: number } | undefined;
      for (;;) {
        if (await shrink(id)) break;
        if (await tightenLeading(id)) break;
        st.leading = minLeading;
        const problems = (await issuesOf(TOO_BIG)).filter((i) => targetOf(i) === id).length;
        if (!best || problems < best.problems) best = { snapshot: { ...st }, problems };
        st.leading = undefined;
        const node = scene.nodes[id]!;
        const width = (await sp.measure()).boxes[id]?.w ?? 0;
        const cols = st.columns ?? 1;
        if (node.type === "item-list" && node.variant !== "stacked" && cols < 4 && width / (cols + 1) >= minColumnWidth) {
          st.columns = cols + 1;
          st.textScale = undefined;
          st.leading = undefined;
          log.push(`${id}: reflowed into ${cols + 1} columns`);
          continue;
        }
        if (best) Object.assign(st, best.snapshot);
        log.push(`${id}: still does not fit; flagged`);
        break;
      }
    }

    // 4. Space: when the type can grow no more and the columns still have room, open up the spacing
    // between dishes and sections, so a short menu fills its page instead of stopping halfway. Last,
    // so a node that needed shrinking is already fixed and does not hold the whole page back.
    if (maxSpacing > 1) {
      spacing =
        (await largest(1, maxSpacing, async (v) => {
          spacing = v;
          return !(await bodyFails(TOO_BIG));
        })) ?? 1;
      if (spacing > 1) log.push(`spacing ${spacing}×`);
    }

    await apply();
    const final = await sp.measure({ full: options.fullCheck ?? true });
    return { ops: diffOps(scene, scale, spacing, state), issues: final.issues, typeScale: scale, spacing, log };

    async function shrink(id: string): Promise<boolean> {
      const st = state.get(id)!;
      st.leading = undefined;
      const kFloor =
        (await smallest(minTextScale, 1, async (v) => {
          st.textScale = v;
          return !(await failsFor(id, TOO_SMALL));
        })) ?? 1;
      const k = await largest(kFloor, 1, async (v) => {
        st.textScale = v;
        return !(await failsFor(id));
      });
      if (k === undefined) {
        st.textScale = kFloor === 1 ? undefined : kFloor;
        return false;
      }
      st.textScale = Math.abs(k - 1) < 0.005 ? undefined : round(k);
      if (st.textScale) log.push(`${id}: shrunk to ${st.textScale}×`);
      return true;
    }

    async function tightenLeading(id: string): Promise<boolean> {
      const st = state.get(id)!;
      const lh = await largest(minLeading, 1, async (v) => {
        st.leading = v;
        return !(await failsFor(id));
      });
      if (lh === undefined) {
        st.leading = undefined;
        return false;
      }
      st.leading = round(lh);
      log.push(`${id}: leading tightened to ${st.leading}×`);
      return true;
    }
  } finally {
    await sp.close();
  }
}

/**
 * The largest value in [low, high] that passes, to two decimal places, assuming bigger values
 * fail once smaller ones do. Undefined when even `low` fails.
 */
async function largest(low: number, high: number, passes: (v: number) => Promise<boolean>): Promise<number | undefined> {
  let a = Math.ceil(low * 100);
  let b = Math.floor(high * 100);
  if (b < a) b = a;
  if (await passes(b / 100)) return b / 100;
  if (!(await passes(a / 100))) return undefined;
  // Invariant: a passes, b fails.
  while (b - a > 1) {
    const m = Math.floor((a + b) / 2);
    if (await passes(m / 100)) a = m;
    else b = m;
  }
  await passes(a / 100);
  return a / 100;
}

/** The smallest value in [low, high] that passes, assuming bigger values keep passing. */
async function smallest(low: number, high: number, passes: (v: number) => Promise<boolean>): Promise<number | undefined> {
  let a = Math.ceil(low * 100);
  let b = Math.floor(high * 100);
  if (b < a) b = a;
  if (await passes(a / 100)) return a / 100;
  if (!(await passes(b / 100))) return undefined;
  // Invariant: a fails, b passes.
  while (b - a > 1) {
    const m = Math.floor((a + b) / 2);
    if (await passes(m / 100)) b = m;
    else a = m;
  }
  await passes(b / 100);
  return b / 100;
}

async function applyState(sp: ScenePage, scale: number, spacing: number, state: Map<string, NodeState>): Promise<void> {
  const nodes = [...state].map(([id, s]) => ({ id, t: s.textScale === undefined ? null : scale * s.textScale, lh: s.leading ?? null, cols: s.columns ?? null }));
  await sp.page.evaluate(
    ({ scale, spacing, nodes }) => {
      // One type scale and spacing for every page of a sequence.
      for (const page of Array.from(document.querySelectorAll<HTMLElement>(".ms-page"))) {
        page.style.setProperty("--ms-t", String(scale));
        page.style.setProperty("--ms-sp", String(spacing));
      }
      for (const n of nodes) {
        const el = document.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(n.id)}"]`);
        if (!el) continue;
        if (n.t === null) el.style.removeProperty("--ms-t");
        else el.style.setProperty("--ms-t", String(n.t));
        if (n.lh === null) el.style.removeProperty("--ms-lh");
        else el.style.setProperty("--ms-lh", String(n.lh));
        const list = el.querySelector<HTMLElement>(":scope > .ms-inner > .ms-items");
        if (list && n.cols !== null) list.style.gridTemplateColumns = n.cols > 1 ? `repeat(${n.cols},minmax(0,1fr))` : "";
      }
    },
    { scale, spacing, nodes },
  );
}

/** Maps every node to the top-level node that holds it: itself, or its outermost group. */
function topLevelOwners(scene: Scene): Map<string, string> {
  const parent = new Map<string, string>();
  for (const [id, node] of Object.entries(scene.nodes)) {
    if (node.type === "group") node.children.forEach((c) => parent.set(c, id));
  }
  const owners = new Map<string, string>();
  for (const id of Object.keys(scene.nodes)) {
    let top = id;
    while (parent.has(top)) top = parent.get(top)!;
    owners.set(id, top);
  }
  return owners;
}

function diffOps(scene: Scene, scale: number, spacing: number, state: Map<string, NodeState>): PatchOp[] {
  const ops: PatchOp[] = [];
  if (round(scene.canvas.typeScale) !== scale) ops.push({ op: "replace", path: "/canvas/typeScale", value: scale });
  if ((scene.canvas.spacing ?? 1) !== spacing) {
    ops.push(spacing === 1 ? { op: "remove", path: "/canvas/spacing" } : { op: "add", path: "/canvas/spacing", value: spacing });
  }
  for (const [id, s] of state) {
    const node = scene.nodes[id]!;
    const base = `/nodes/${escapePointer(id)}`;
    for (const key of ["textScale", "leading"] as const) {
      const now = s[key];
      if (now === node[key]) continue;
      if (now === undefined) ops.push({ op: "remove", path: `${base}/${key}` });
      else ops.push({ op: "add", path: `${base}/${key}`, value: now });
    }
    if (node.type === "item-list" && s.columns !== undefined && s.columns !== node.columns) {
      ops.push({ op: "replace", path: `${base}/columns`, value: s.columns });
    }
  }
  return ops;
}

function escapePointer(segment: string): string {
  return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}

function round(v: number): number {
  return Math.round(v * 100) / 100;
}
