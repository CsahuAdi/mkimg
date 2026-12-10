import * as z from "zod";
import type { MenuDocument, SceneInput, SceneNode, Slot, TypeRoleName } from "../schema";
import type { StyleDefinition } from "../styles";
import { FIGURE_GAP_PT } from "../renderer/css";
import { splitColumns, summarizeSections } from "./content";
import { kindOf } from "../kinds";
import { canvasFor, FORMATS, type FormatId, type FormatSpec } from "./formats";
import { listColumns, listPageDoc, listPagePlan, pageDoc, pagePlan, paginateList, paginatePoster } from "./paginate";

export const COMPOSITION_IDS = ["masthead-columns", "offset-hero", "photo-corner", "text-only", "stacked", "post-hero", "post-split", "poster-type", "poster-photo", "poster-band"] as const;
export type CompositionId = (typeof COMPOSITION_IDS)[number];

/** What the owner calls each layout. */
export const COMPOSITION_NAMES: Record<CompositionId, string> = {
  "masthead-columns": "Title across the top, columns below",
  "offset-hero": "Photo beside the first column",
  "photo-corner": "Round photo in the corner",
  "text-only": "Text only, in columns",
  stacked: "One centred column",
  "post-hero": "Photo band under the title",
  "post-split": "Round photo beside the title",
  "poster-type": "Type only, no photo",
  "poster-band": "Offer on a colour band",
  "poster-photo": "Photo under the headline",
};
export const HERO_SIZES = ["none", "small", "medium", "large"] as const;
export type HeroSize = (typeof HERO_SIZES)[number];

/**
 * What the layout planner decides: a composition from the style's grammar and its parameters.
 * Never positions: code turns this into grid slots. Kept to plain objects and arrays so it
 * works as a structured-output schema.
 */
export const LayoutPlan = z.object({
  composition: z.enum(COMPOSITION_IDS),
  columns: z.array(z.array(z.string())).describe("Section ids for each column, left to right, each column top to bottom; empty for a poster with no item list"),
  hero: z.enum(HERO_SIZES).describe("Size of the photo, or none"),
  listVariant: z.enum(["dotted-leader", "ruled", "stacked"]).describe("How dish lines are drawn"),
  qr: z.boolean().describe("Show a QR code to the online menu; only when the brief has a URL"),
  pages: z
    .int()
    .min(1)
    .max(10)
    .optional()
    .describe("Pages the content runs across (leave out for 1): 1, or more for a carousel, slides or both sides of a leaflet when one page cannot hold it all at a readable size"),
  rationale: z.string().describe("One or two sentences on why this composition fits this content"),
});
export type LayoutPlan = z.infer<typeof LayoutPlan>;

export interface Composition {
  id: CompositionId;
  /** Which kinds it is for: list kinds (menus, price lists) or poster kinds (offers, events, announcements). */
  layout: "list" | "poster";
  /** Shown to the planner. */
  description: string;
  formats: FormatId[];
  styles: string[];
  minColumns: number;
  maxColumns: number;
  heroes: HeroSize[];
  /** Poster compositions: how the poster is laid out, which the paginator needs too. */
  poster?: PosterOptions;
  build(ctx: BuildContext): Record<string, SceneNodeInput>;
}

export interface PosterOptions {
  photo: boolean;
  align: "start" | "center";
  band?: boolean;
}

type SceneNodeInput = z.input<typeof SceneNode>;

export interface BuildContext {
  menu: MenuDocument;
  format: FormatSpec;
  style: StyleDefinition;
  plan: LayoutPlan;
  qrUrl?: string;
  /** A page after the first of a sequence: the title runs small at the top, with no headline or photo. */
  continued?: boolean;
}

const ALL_STYLES = ["editorial-warm", "street-bold", "clean-modern"];

const HERO_ROWS: Record<FormatId, Record<Exclude<HeroSize, "none">, number>> = {
  "a4": { small: 5, medium: 7, large: 9 },
  "a5": { small: 3, medium: 5, large: 6 },
  "table-tent": { small: 3, medium: 4, large: 5 },
  "instagram-post": { small: 2, medium: 3, large: 4 },
  "portrait-post": { small: 3, medium: 4, large: 5 },
  "instagram-story": { small: 3, medium: 4, large: 6 },
  slide: { small: 3, medium: 4, large: 6 },
};

/** The largest the title may grow, as a multiple of the style's display size at the format's base scale. */
const TITLE_MAX: Record<FormatId, number> = {
  "a4": 1.3,
  "a5": 1.1,
  "table-tent": 0.8,
  "instagram-post": 1.2,
  "portrait-post": 1.2,
  "instagram-story": 1.2,
  slide: 1.2,
};

const NOTE_ROWS: Record<FormatId, number> = { a4: 2, a5: 2, "table-tent": 2, "instagram-post": 0, "portrait-post": 1, "instagram-story": 1, slide: 1 };
/** QR block size in grid cells: [columns, rows], placed bottom right. */
const QR_CELLS: Partial<Record<FormatId, [number, number]>> = { "a4": [3, 3], "a5": [2, 4], "table-tent": [2, 4] };

const slot = (col: [number, number], row: [number, number]): Slot => ({ col, row });

/** Rows the composition may use, after the platform's safe areas. */
function usableRows(f: FormatSpec): [number, number] {
  return [1 + f.safeRows[0], f.canvas.grid.rows - f.safeRows[1]];
}

/** Subtitle (if any) over the title. Returns the first free row. */
function header(ctx: BuildContext, nodes: Record<string, SceneNodeInput>, cols: [number, number], row: number, opts: { align?: "start" | "center"; titleRows?: number } = {}): number {
  const align = opts.align ?? "start";
  if (ctx.menu.subtitle) {
    nodes.label = { type: "text", role: "label", bind: "content:/subtitle", align, slot: slot(cols, [row, row]), valign: "end" };
    row += 1;
  }
  const titleRows = opts.titleRows ?? 2;
  const rolePt = ctx.style.roles.display.sizePt * ctx.format.baseScale;
  const maxPt = round1(rolePt * TITLE_MAX[ctx.format.id]);
  nodes.title = {
    type: "text",
    role: "display",
    bind: "content:/title",
    align,
    slot: slot(cols, [row, row + titleRows - 1]),
    valign: "end",
    fit: { minPt: round1(maxPt * 0.45), maxPt },
  };
  return row + titleRows;
}

/** Notes and the QR code along the bottom. Returns the last row left for content. */
function footer(ctx: BuildContext, nodes: Record<string, SceneNodeInput>, lastRow: number, align: "start" | "center" = "start"): number {
  const { cols } = ctx.format.canvas.grid;
  const qrCells = ctx.plan.qr && ctx.qrUrl ? QR_CELLS[ctx.format.id] : undefined;
  const noteRows = ctx.menu.notes.length ? NOTE_ROWS[ctx.format.id] : 0;
  if (qrCells) {
    const [qc, qr] = qrCells;
    nodes.qr = { type: "qr", url: ctx.qrUrl!, label: kindOf(ctx.menu).qrLabel, slot: slot([cols - qc + 1, cols], [lastRow - qr + 1, lastRow]) };
  }
  if (noteRows) {
    const noteCols: [number, number] = qrCells ? [1, cols - qrCells[0]] : [1, cols];
    nodes.notes = { type: "text", role: "caption", bind: "content:/notes", align, slot: slot(noteCols, [lastRow - noteRows + 1, lastRow]), valign: "end" };
  }
  const used = Math.max(noteRows, qrCells?.[1] ?? 0);
  return lastRow - used;
}

function hero(ctx: BuildContext, nodes: Record<string, SceneNodeInput>, cols: [number, number], row: number, size: Exclude<HeroSize, "none">, opts: { bleed?: boolean } = {}): number {
  const rows = HERO_ROWS[ctx.format.id][size];
  const fullWidth = cols[0] === 1 && cols[1] === ctx.format.canvas.grid.cols;
  // Street bold runs photos edge to edge unless told not to; other styles bleed only when asked.
  const bleed = fullWidth && (opts.bleed ?? ctx.style.id === "street-bold");
  nodes.hero = {
    type: "image",
    asset: "hero",
    alt: "Photo",
    slot: slot(cols, [row, row + rows - 1]),
    bleed: bleed ? "x" : "none",
    // Clean modern softens corners, except on a photo that runs off the page.
    mask: ctx.style.id === "clean-modern" && !bleed ? "rounded" : "none",
  };
  return row + rows;
}

function divider(nodes: Record<string, SceneNodeInput>, cols: [number, number], row: number): number {
  nodes.rule = { type: "divider", slot: slot(cols, [row, row]), valign: "center" };
  return row + 1;
}

/** One group per column of sections, splitting the grid columns by how wide each column's lines run. */
function columns(ctx: BuildContext, nodes: Record<string, SceneNodeInput>, sectionCols: string[][], cols: [number, number], rows: [number, number], prefix = "col"): void {
  const summaries = new Map(summarizeSections(ctx.menu).map((s) => [s.id, s]));
  const widths = sectionCols.map((ids) => Math.max(...ids.map((id) => summaries.get(id)?.widestLine ?? 20)));
  const spans = splitColumns(cols[1] - cols[0] + 1, widths);
  sectionCols.forEach((ids, i) => {
    const [a, b] = spans[i]!;
    for (const id of ids) {
      nodes[`list-${id}`] = {
        type: "item-list",
        bind: `content:/sections/${id}`,
        variant: ctx.plan.listVariant,
        ...(ctx.menu.sections[id]?.untitled ? { showHeading: false } : {}),
      };
    }
    nodes[`${prefix}${i + 1}`] = {
      type: "group",
      children: ids.map((id) => `list-${id}`),
      direction: "column",
      gap: ctx.format.sectionGap,
      slot: slot([cols[0] + a - 1, cols[0] + b - 1], rows),
    };
  });
}

/**
 * A page after the first of a list that runs across pages: the title small at the top, a rule, the
 * sections in columns, and on the last page the notes and QR code.
 */
export function continuedList(ctx: BuildContext, align: "start" | "center" = "start"): Record<string, SceneNodeInput> {
  const nodes: Record<string, SceneNodeInput> = {};
  const { cols } = ctx.format.canvas.grid;
  const [first, last] = usableRows(ctx.format);
  nodes.title = { type: "text", role: "label", bind: "content:/title", align, slot: slot([1, cols], [first, first]), valign: "end" };
  const row = divider(nodes, [1, cols], first + 1);
  const end = footer(ctx, nodes, last, align);
  columns(ctx, nodes, ctx.plan.columns, [1, cols], [row, end]);
  return nodes;
}

/** How big a poster's headline may grow, as a multiple of the style's display size at the format's base scale. */
const HEADLINE_MAX: Record<FormatId, number> = { a4: 3, a5: 2.2, "table-tent": 1.6, "instagram-post": 1.7, "portrait-post": 1.8, "instagram-story": 1.9, slide: 1.7 };
const PHOTO_ROWS: Record<FormatId, Record<Exclude<HeroSize, "none">, number>> = {
  "a4": { small: 5, medium: 7, large: 9 },
  "a5": { small: 4, medium: 5, large: 7 },
  "table-tent": { small: 3, medium: 5, large: 6 },
  "instagram-post": { small: 2, medium: 3, large: 4 },
  "portrait-post": { small: 3, medium: 4, large: 5 },
  "instagram-story": { small: 3, medium: 5, large: 6 },
  slide: { small: 3, medium: 4, large: 5 },
};

/** A poster's blocks, sorted into the parts a poster composition places. */
export interface PosterParts {
  kickers: string[];
  headline?: string;
  offer?: string;
  /** Dates, places and body lines, in the owner's order. */
  details: string[];
  cta?: string;
  /** Fine print, then any further calls to action, as small type at the foot. */
  fine: string[];
  /** Stats (all of them, together, where the first stood), charts, steps and tables, in the owner's order. */
  figures: Figure[];
}

export type Figure = { type: "stats"; ids: string[] } | { type: "chart" | "steps" | "table"; id: string };

export function posterParts(doc: MenuDocument): PosterParts {
  const parts: PosterParts = { kickers: [], details: [], fine: [], figures: [] };
  for (const id of doc.blockOrder) {
    const b = doc.blocks[id];
    if (!b) continue;
    if (b.type === "stat") {
      const stats = parts.figures.find((f) => f.type === "stats");
      if (stats && stats.type === "stats") stats.ids.push(id);
      else parts.figures.push({ type: "stats", ids: [id] });
    } else if (b.type === "chart" || b.type === "steps" || b.type === "table") parts.figures.push({ type: b.type, id });
    else if (b.type === "text" && b.role === "headline" && !parts.headline) parts.headline = id;
    else if (b.type === "text" && b.role === "kicker") parts.kickers.push(id);
    else if (b.type === "text" && b.role === "fine-print") parts.fine.push(id);
    else if (b.type === "offer" && !parts.offer) parts.offer = id;
    else if (b.type === "cta" && !parts.cta) parts.cta = id;
    else if (b.type === "cta") parts.fine.push(id);
    else parts.details.push(id);
  }
  return parts;
}

interface Segment {
  /** Rows the content needs at its base size. */
  min: number;
  /** Rows it needs to grow to its largest size; spare rows go here first. */
  want?: number;
  weight: number;
  /** Rows the segment keeps however crowded the page is (default 1). */
  floor?: number;
  /**
   * Gives up rows before the others when the page is crowded, and takes spare rows after them:
   * a photo (2) first, then other text (0), the headline and offer (-1), and a stat poster's stats or
   * a chart's bars (-2) last.
   */
  yields?: number;
  place(rows: [number, number]): void;
}

/** Splits rows top to bottom: each segment gets its minimum, and the rest goes by weight. */
function stackSegments(segments: Segment[], rows: [number, number]): void {
  const total = rows[1] - rows[0] + 1;
  const mins = segments.map((s) => s.min);
  // Too little room: trim the segments that yield, then the other flexible ones from the bottom up,
  // each down to its floor. Fixed segments (weight 0) keep their rows.
  let over = mins.reduce((a, b) => a + b, 0) - total;
  const order = [...segments.keys()].reverse().sort((a, b) => (segments[b]!.yields ?? 0) - (segments[a]!.yields ?? 0));
  for (const i of order) {
    if (over <= 0) break;
    if (segments[i]!.weight === 0) continue;
    const cut = Math.max(0, Math.min(over, mins[i]! - (segments[i]!.floor ?? 1)));
    mins[i]! -= cut;
    over -= cut;
  }
  // Still too full: go below the floors, to one row each, so the scene still builds and the fitter
  // reports what overflows (a layout problem the planner can act on) instead of a broken slot.
  for (let i = segments.length - 1; over > 0 && i >= 0; i--) {
    const cut = Math.max(0, Math.min(over, mins[i]! - 1));
    mins[i]! -= cut;
    over -= cut;
  }
  // Spare rows go toward each segment's growth target in the yields order (headline and offer, then
  // other text, then photos), in proportion to what each lacks.
  let spare = Math.max(0, total - mins.reduce((a, b) => a + b, 0));
  for (const level of [-2, -1, 0, 1, 2]) {
    const lack = segments.map((s, i) => ((s.yields ?? 0) === level ? Math.max(0, (s.want ?? 0) - mins[i]!) : 0));
    const lackSum = lack.reduce((a, b) => a + b, 0);
    if (lackSum === 0 || spare === 0) continue;
    const give = lack.map((l) => (spare >= lackSum ? l : Math.floor((spare * l) / lackSum)));
    let rest = Math.min(spare, lackSum) - give.reduce((a, b) => a + b, 0);
    for (const i of [...lack.keys()].sort((a, b) => lack[b]! - give[b]! - (lack[a]! - give[a]!))) {
      if (rest <= 0) break;
      if (give[i]! < lack[i]!) {
        give[i]! += 1;
        rest -= 1;
      }
    }
    give.forEach((g, i) => (mins[i]! += g));
    spare -= give.reduce((a, b) => a + b, 0);
  }
  const weights = segments.map((s) => s.weight);
  const weightSum = weights.reduce((a, b) => a + b, 0) || 1;
  const extra = weights.map((w) => Math.floor((spare * w) / weightSum));
  let left = spare - extra.reduce((a, b) => a + b, 0);
  for (const i of [...weights.keys()].sort((a, b) => weights[b]! - weights[a]!)) {
    if (left <= 0) break;
    if (weights[i]! > 0) {
      extra[i]! += 1;
      left -= 1;
    }
  }
  let row = rows[0];
  segments.forEach((seg, i) => {
    const n = mins[i]! + extra[i]!;
    if (n <= 0) return;
    seg.place([row, Math.min(rows[1], row + n - 1)]);
    row += n;
  });
}

/**
 * Rows a poster's text segment needs to hold its lines at the base size, or with `grow` at the
 * largest size the fitter may grow them to (the kind's typeGrow). The fitter's
 * page-wide scale stops at the tightest slot, so slots sized for base-size text would keep every
 * line at its base size and leave the spare rows empty. Line counts are estimates from text length.
 */
function posterRows(ctx: BuildContext) {
  const { canvas } = ctx.format;
  const g = canvas.grid;
  const rowH = (canvas.h - 2 * g.margin - (g.rows - 1) * g.gutter) / g.rows;
  const unitsPerPt = canvas.unit === "mm" ? 25.4 / 72 : 96 / 72;
  const width = canvas.w - 2 * g.margin;
  /** The height, in the canvas unit, of the texts set in one role, one paragraph each. */
  const height = (role: TypeRoleName, texts: string[], o: PosterTextOptions = {}): number => {
    const r = ctx.style.roles[role];
    const { gapLines = 0, widthShare = 1 } = o;
    const size = (o.sizePt ?? r.sizePt * ctx.format.baseScale * (o.grow ? kindOf(ctx.menu).typeGrow : 1)) * unitsPerPt;
    const charW = size * (r.upper ? 0.72 : 0.52) * (1 + (r.letterSpacingEm ?? 0));
    const lines = texts.reduce((n, t) => n + Math.max(1, Math.ceil((t.length * charW) / (width * widthShare))), 0);
    return (lines + gapLines * Math.max(0, texts.length - 1)) * size * r.lineHeight + (o.extra ?? 0);
  };
  const rows = (h: number) => Math.max(1, Math.ceil((h + g.gutter) / (rowH + g.gutter)));
  const rowsFor = (role: TypeRoleName, texts: string[], o: PosterTextOptions = {}) => rows(height(role, texts, o));
  return Object.assign(rowsFor, { height, rows, rowHeight: rowH, unitsPerPt });
}

interface PosterTextOptions {
  gapLines?: number;
  widthShare?: number;
  sizePt?: number;
  grow?: boolean;
  /** Height to add, in the canvas unit: a gap above the text. */
  extra?: number;
}

const blockBind = (id: string) => `content:/blocks/${id}/text`;
const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * A poster from blocks, top to bottom: the business name, kickers, the headline, a photo (if any),
 * the offer, details, a few listed items, the call to action with its QR code, and fine print.
 */
function poster(ctx: BuildContext, opts: PosterOptions): Record<string, SceneNodeInput> {
  const { nodes, segments } = posterSegments(ctx, opts);
  stackSegments(segments, usableRows(ctx.format));
  return nodes;
}

/**
 * Rows a poster page needs at its base sizes, and the rows it has: the paginator fills pages
 * until the next part would take a page past what it has.
 */
export function posterNeed(ctx: BuildContext, opts: PosterOptions): { need: number; rows: number } {
  const { segments } = posterSegments(ctx, opts);
  const [first, last] = usableRows(ctx.format);
  return { need: segments.reduce((n, s) => n + s.min, 0), rows: last - first + 1 };
}

function posterSegments(ctx: BuildContext, opts: PosterOptions): { nodes: Record<string, SceneNodeInput>; segments: Segment[] } {
  const nodes: Record<string, SceneNodeInput> = {};
  const doc = ctx.menu;
  const parts = posterParts(doc);
  const { cols } = ctx.format.canvas.grid;
  const full: [number, number] = [1, cols];
  const align = opts.align;
  const display = ctx.style.roles.display.sizePt * ctx.format.baseScale;
  const headlineMax = round1(display * HEADLINE_MAX[ctx.format.id]);
  const headlineText = parts.headline ? (doc.blocks[parts.headline] as { text: string }).text : doc.title;
  const segments: Segment[] = [];
  const textOf = (id: string) => doc.blocks[id]?.text ?? "";
  const rowsFor = posterRows(ctx);

  // The business name sits small at the top, unless it is the headline itself. A continued page
  // carries it as a running head, and leaves the headline and photo to the first page.
  if (doc.titleUnset) {
    // No business was named: there is no name to print.
  } else if (ctx.continued) {
    segments.push({ min: rowsFor("label", [doc.title]), want: rowsFor("label", [doc.title], { grow: true }), weight: 0, place: (rows) => (nodes.title = { type: "text", role: "label", bind: "content:/title", align, slot: slot(full, rows), valign: "end" }) });
  } else if (parts.headline && !sameText(doc.title, headlineText)) {
    segments.push({ min: rowsFor("label", [doc.title]), want: rowsFor("label", [doc.title], { grow: true }), weight: 0, place: (rows) => (nodes.title = { type: "text", role: "label", bind: "content:/title", align, slot: slot(full, rows), valign: "end" }) });
  }
  for (const id of parts.kickers) {
    segments.push({ min: rowsFor("label", [textOf(id)]), want: rowsFor("label", [textOf(id)], { grow: true }), weight: 0, place: (rows) => (nodes[`block-${id}`] = { type: "text", role: "label", bind: blockBind(id), align, slot: slot(full, rows), valign: "end" }) });
  }
  // The headline and offer keep room for most of their largest size, so they stay well above the body.
  if (!ctx.continued) segments.push({
    min: Math.max(2, rowsFor("display", [headlineText], { sizePt: headlineMax * 0.55 })),
    want: rowsFor("display", [headlineText], { sizePt: headlineMax * 0.85 }),
    weight: 4,
    floor: 2,
    yields: -1,
    place: (rows) =>
      (nodes[parts.headline ? `block-${parts.headline}` : "title"] = {
        type: "text",
        role: "display",
        bind: parts.headline ? blockBind(parts.headline) : "content:/title",
        align,
        slot: slot(full, rows),
        valign: "end",
        fit: { minPt: round1(headlineMax * 0.35), maxPt: headlineMax },
      }),
  });
  if (opts.photo && !ctx.continued) {
    const size = ctx.plan.hero === "none" ? "medium" : ctx.plan.hero;
    const photoRows = PHOTO_ROWS[ctx.format.id][size];
    const bleed = ctx.style.id === "street-bold";
    segments.push({
      min: Math.max(2, photoRows - 1),
      want: photoRows,
      weight: 2,
      floor: 2,
      yields: 2,
      place: (rows) =>
        (nodes.hero = {
          type: "image",
          asset: "hero",
          alt: "Photo",
          slot: slot(full, rows),
          bleed: bleed ? "x" : "none",
          mask: ctx.style.id === "clean-modern" && !bleed ? "rounded" : "none",
        }),
    });
  }
  if (parts.offer) {
    const id = parts.offer;
    segments.push({
      // On a band, the offer's rows also hold the band around it.
      min: Math.max(opts.band ? 3 : 2, rowsFor("display", [textOf(id)], { sizePt: headlineMax * 0.85 * 0.5 * (opts.band ? 1.6 : 1) })),
      want: rowsFor("display", [textOf(id)], { sizePt: headlineMax * 0.85 * 0.85 * (opts.band ? 1.6 : 1) }),
      weight: 3,
      floor: opts.band ? 3 : 2,
      yields: -1,
      place: (rows) => {
        const maxPt = round1(headlineMax * 0.85);
        if (!opts.band) {
          nodes[`block-${id}`] = { type: "text", role: "display", tone: "accent", bind: blockBind(id), align, slot: slot(full, rows), valign: "center", fit: { minPt: round1(headlineMax * 0.3), maxPt } };
          return;
        }
        // The offer on a full-width band of the accent colour, in the page colour. Its size stays
        // under two thirds of the band's height so the band shows around it.
        const g = ctx.format.canvas.grid;
        const n = rows[1] - rows[0] + 1;
        const bandPt = ((n * rowsFor.rowHeight + (n - 1) * g.gutter) / rowsFor.unitsPerPt) * 0.62;
        // One line where it can be; a long offer may take two, each half the band's measure.
        const r = ctx.style.roles.display;
        const widthPt = (ctx.format.canvas.w - 2 * g.margin) / rowsFor.unitsPerPt;
        const oneLinePt = widthPt / (textOf(id).length * (r.upper ? 0.62 : 0.52));
        const capped = round1(Math.min(maxPt, bandPt, Math.max(oneLinePt, bandPt / 2)));
        nodes.band = { type: "shape", shape: "rect", fill: "accent", slot: slot(full, rows), bleed: "x", z: 0 };
        nodes[`block-${id}`] = { type: "text", role: "display", tone: "paper", bind: blockBind(id), align, slot: slot(full, rows), valign: "center", z: 1, fit: { minPt: round1(Math.min(headlineMax * 0.3, capped)), maxPt: capped } };
      },
    });
  }
  for (const figure of parts.figures) segments.push(figureSegment(ctx, nodes, figure, rowsFor, align));
  const qrCells = ctx.plan.qr && ctx.qrUrl ? QR_CELLS[ctx.format.id] : undefined;
  // With no item list or QR code between them, the details and the call to action share one slot,
  // so the page's type scale is held by their total height rather than by the tighter of two slots.
  const ctaJoins = Boolean(parts.cta) && !qrCells && ctx.plan.columns.length === 0 && parts.details.length > 0;
  if (parts.details.length) {
    const roleOf = (id: string) => (doc.blocks[id]!.type === "text" ? "body" : "subheading");
    // Each line at its own role's size, the gaps between them, and the call to action a section's
    // gap below, rounded to rows once.
    const bodyRows = (grow: boolean) =>
      rowsFor.rows(
        parts.details.reduce((h, id) => h + rowsFor.height(roleOf(id), [textOf(id)], { grow }), 0) +
          (ctx.format.sectionGap / 2) * (parts.details.length - 1) +
          (ctaJoins ? rowsFor.height("heading", [textOf(parts.cta!)], { grow, extra: ctx.format.sectionGap }) : 0),
      );
    const min = bodyRows(false);
    segments.push({
      min,
      want: bodyRows(true),
      // Grouped text cannot shrink line by line as a single text can, so it keeps its base rows.
      floor: ctaJoins || parts.details.length > 1 ? min : 1,
      weight: parts.details.length + (ctaJoins ? 1 : 0),
      place: (rows) => {
        for (const id of parts.details) nodes[`block-${id}`] = { type: "text", role: roleOf(id), bind: blockBind(id), align };
        const children = parts.details.map((id) => `block-${id}`);
        if (ctaJoins) {
          nodes[`block-${parts.cta}`] = { type: "text", role: "heading", tone: "accent", bind: blockBind(parts.cta!), align };
          // The call to action sits a section's gap below the details.
          nodes.details = { type: "group", children, direction: "column", gap: ctx.format.sectionGap / 2 };
          nodes.body = { type: "group", children: ["details", `block-${parts.cta}`], direction: "column", gap: ctx.format.sectionGap, slot: slot(full, rows) };
          return;
        }
        if (children.length === 1) {
          nodes[children[0]!] = { ...(nodes[children[0]!] as object), slot: slot(full, rows), valign: "center" } as SceneNodeInput;
          return;
        }
        nodes.details = { type: "group", children, direction: "column", gap: ctx.format.sectionGap / 2, slot: slot(full, rows), valign: "center" };
      },
    });
  }
  if (ctx.plan.columns.length) {
    const lines = summarizeSections(doc)
      .filter((s) => ctx.plan.columns.flat().includes(s.id))
      .reduce((n, s) => n + s.lines, 0);
    // One line per heading, item and extra line, at the item size, split across the plan's columns.
    const perColumn = Array.from({ length: Math.ceil(lines / ctx.plan.columns.length) }, () => "");
    const listRows = (grow: boolean) => rowsFor("body", perColumn, { gapLines: 0.3, sizePt: ctx.style.list.itemName.sizePt * ctx.format.baseScale * (grow ? kindOf(doc).typeGrow : 1) });
    // A list does not shrink to fit: it keeps the rows its lines need.
    segments.push({ min: Math.max(2, listRows(false)), want: listRows(true), floor: Math.max(2, listRows(false)), weight: Math.max(2, lines / 3), place: (rows) => columns(ctx, nodes, ctx.plan.columns, full, rows) });
  }
  if ((parts.cta && !ctaJoins) || qrCells) {
    segments.push({
      min: Math.max(qrCells ? qrCells[1] : 1, parts.cta ? rowsFor("heading", [textOf(parts.cta)], { widthShare: qrCells ? 0.7 : 1 }) : 1),
      want: Math.max(qrCells ? qrCells[1] : 1, parts.cta ? rowsFor("heading", [textOf(parts.cta)], { widthShare: qrCells ? 0.7 : 1, grow: true }) : 1),
      weight: qrCells ? 0 : 1,
      place: (rows) => {
        const textCols: [number, number] = qrCells ? [1, cols - qrCells[0]] : full;
        if (parts.cta && !ctaJoins) {
          nodes[`block-${parts.cta}`] = { type: "text", role: "heading", tone: "accent", bind: blockBind(parts.cta), align: qrCells ? "start" : align, slot: slot(textCols, rows), valign: "center" };
        }
        if (qrCells) {
          const label = parts.cta ? undefined : kindOf(doc).qrLabel;
          nodes.qr = { type: "qr", url: ctx.qrUrl!, ...(label ? { label } : {}), slot: slot([cols - qrCells[0] + 1, cols], [rows[1] - qrCells[1] + 1, rows[1]]) };
        }
      },
    });
  }
  const small = [...parts.fine.map((id) => ({ id, bind: blockBind(id) })), ...(doc.notes.length ? [{ id: "notes", bind: "content:/notes" }] : [])];
  if (small.length) {
    segments.push({
      min: rowsFor("caption", small.map((x) => (x.id === "notes" ? doc.notes.join(" ") : textOf(x.id)))),
      want: rowsFor("caption", small.map((x) => (x.id === "notes" ? doc.notes.join(" ") : textOf(x.id))), { grow: true }),
      weight: 0,
      place: (rows) => {
        if (small.length === 1) {
          const [only] = small;
          nodes[only!.id === "notes" ? "notes" : `block-${only!.id}`] = { type: "text", role: "caption", bind: only!.bind, align, slot: slot(full, rows), valign: "end" };
          return;
        }
        for (const s of small) nodes[s.id === "notes" ? "notes" : `block-${s.id}`] = { type: "text", role: "caption", bind: s.bind, align };
        nodes.foot = { type: "group", children: small.map((s) => (s.id === "notes" ? "notes" : `block-${s.id}`)), direction: "column", gap: 0, slot: slot(full, rows), valign: "end" };
      },
    });
  }
  return { nodes, segments };
}

/**
 * The rows a figure needs and where its nodes go. Stats sit side by side in cells, two or three to a
 * row; a chart, steps or a table takes the full width. Each keeps the rows its content needs at the
 * base size, as a list does, and grows into spare rows.
 */
function figureSegment(ctx: BuildContext, nodes: Record<string, SceneNodeInput>, figure: Figure, rowsFor: ReturnType<typeof posterRows>, align: "start" | "center"): Segment {
  const doc = ctx.menu;
  const { canvas, baseScale } = ctx.format;
  const g = canvas.grid;
  const full: [number, number] = [1, g.cols];
  const grow = kindOf(doc).typeGrow;
  const body = ctx.style.roles.body.sizePt * baseScale;
  const titleH = (text: string | undefined, k: number) => (text ? rowsFor.height("label", [text], { sizePt: ctx.style.list.sectionTitle.sizePt * baseScale * k }) + 6 * k * rowsFor.unitsPerPt : 0);
  // On a stat poster or a chart the figure is the point: it gives up rows after the headline, and takes them first.
  const lead = (doc.kind === "stats" && figure.type === "stats") || (doc.kind === "chart" && figure.type === "chart");
  const sized = (min: number, want: number, place: (rows: [number, number]) => void): Segment => ({ min, want: Math.max(min, want), floor: min, weight: 3, yields: lead ? -2 : 0, place });
  // Every figure keeps a gap above it (FIGURE_GAP_PT at the page's type scale).
  const gap = (k: number) => FIGURE_GAP_PT * baseScale * k * rowsFor.unitsPerPt;

  if (figure.type === "stats") {
    const widthPt = (canvas.w - 2 * g.margin) / rowsFor.unitsPerPt;
    const n = figure.ids.length;
    // Four go in one row on a wide page, two by two on a tall or narrow one.
    const stats = figure.ids.map((id) => doc.blocks[id] as Extract<MenuDocument["blocks"][string], { type: "stat" }>);
    const chars = Math.max(...stats.map((b) => b.value.length));
    const wide = widthPt >= 600 && canvas.w >= canvas.h * 0.9 && chars <= 6;
    const perRow = n === 4 ? (wide ? 4 : 2) : Math.min(n, widthPt >= 300 ? 3 : 2);
    const lines = Math.ceil(n / perRow);
    const spans = splitColumns(g.cols, Array.from({ length: perRow }, () => 1));
    const display = ctx.style.roles.display.sizePt * baseScale;
    // The figure's largest size: as big as a headline, but its longest figure must fit its cell.
    const cellPt = (widthPt - (perRow - 1) * (g.gutter / rowsFor.unitsPerPt)) / perRow;
    const maxPt = round1(Math.min(display * HEADLINE_MAX[ctx.format.id] * 0.9, cellPt / (chars * 0.62)));
    const minPt = round1(Math.min(maxPt, display * 0.5));
    // Each row of stats is its own slot, so each is rounded up to whole grid rows on its own.
    const lineRows = (valuePt: number, k: number) =>
      Array.from({ length: lines }, (_, r) => {
        const row = stats.slice(r * perRow, (r + 1) * perRow);
        const label = Math.max(...row.map((b) => rowsFor.height("body", [b.text], { sizePt: body * 1.05 * k, widthShare: 1 / perRow })));
        return rowsFor.rows(gap(k) + valuePt * rowsFor.unitsPerPt + 4 * baseScale * k * rowsFor.unitsPerPt + label);
      });
    const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
    return sized(sum(lineRows(minPt, 1)), sum(lineRows(maxPt * 0.85, grow)), (rows) => {
      // Rows go to each line of stats in proportion to what it needs.
      const need = lineRows(minPt, 1);
      const total = rows[1] - rows[0] + 1;
      const starts = need.map((_, r) => rows[0] + Math.floor((total * sum(need.slice(0, r))) / sum(need)));
      figure.ids.forEach((id, i) => {
        const r = Math.floor(i / perRow);
        const from = starts[r]!;
        const to = r + 1 < lines ? starts[r + 1]! - 1 : rows[1];
        nodes[`block-${id}`] = { type: "stat", bind: `content:/blocks/${id}`, align, slot: slot(spans[i % perRow]!, [from, Math.max(from, to)]), fit: { minPt, maxPt } };
      });
    });
  }

  const id = figure.id;
  const block = doc.blocks[id]!;
  const nodeId = `block-${id}`;
  const place = (rows: [number, number]) => (nodes[nodeId] = { type: figure.type, bind: `content:/blocks/${id}`, slot: slot(full, rows), valign: "center" } as SceneNodeInput);
  if (block.type === "chart") {
    const height = (k: number) =>
      gap(k) + titleH(block.text, k) + rowsFor.height("body", block.rows.map((r) => r.label), { sizePt: body * 1.15 * k, widthShare: 0.4, gapLines: 0.35 });
    return sized(rowsFor.rows(height(1)), rowsFor.rows(height(grow)), place);
  }
  if (block.type === "steps") {
    const height = (k: number) => gap(k) + titleH(block.text, k) + rowsFor.height("body", block.items, { sizePt: body * 1.2 * k, widthShare: 0.85, gapLines: 0.45 });
    return sized(rowsFor.rows(height(1)), rowsFor.rows(height(grow)), place);
  }
  if (block.type === "table") {
    const cols = block.head.length;
    const rowH = (cells: string[], k: number) => Math.max(...cells.map((c) => rowsFor.height("body", [c || " "], { sizePt: body * 1.1 * k, widthShare: 1 / cols }))) + 8 * k * rowsFor.unitsPerPt;
    const height = (k: number) => gap(k) + titleH(block.text, k) + rowH(block.head, k) + block.rows.reduce((h, r) => h + rowH(r, k), 0);
    return sized(rowsFor.rows(height(1)), rowsFor.rows(height(grow)), place);
  }
  throw new Error(`Block "${id}" is not a ${figure.type}`);
}

export const COMPOSITIONS: Record<CompositionId, Composition> = {
  "masthead-columns": {
    id: "masthead-columns",
    layout: "list",
    description:
      "Subtitle and title across the top, an optional full-width photo band under them, then the sections in 1 to 3 columns, notes and QR along the bottom. The all-rounder for print menus of any length.",
    formats: ["a4", "a5"],
    styles: ALL_STYLES,
    minColumns: 1,
    maxColumns: 3,
    heroes: ["none", "small", "medium", "large"],
    build(ctx) {
      const nodes: Record<string, SceneNodeInput> = {};
      const { cols } = ctx.format.canvas.grid;
      const [first, last] = usableRows(ctx.format);
      let row = header(ctx, nodes, [1, cols], first);
      row = ctx.plan.hero === "none" ? divider(nodes, [1, cols], row) : hero(ctx, nodes, [1, cols], row, ctx.plan.hero);
      const end = footer(ctx, nodes, last);
      columns(ctx, nodes, ctx.plan.columns, [1, cols], [row, end]);
      return nodes;
    },
  },
  "offset-hero": {
    id: "offset-hero",
    layout: "list",
    description:
      "Title over a photo that takes the left 7 of 12 columns; the first column of sections sits beside the photo, the remaining columns run full width below it. Editorial and asymmetric; best when one short section (5 dishes or fewer) can sit beside the photo.",
    formats: ["a4"],
    styles: ALL_STYLES,
    minColumns: 2,
    maxColumns: 4,
    heroes: ["small", "medium", "large"],
    build(ctx) {
      const nodes: Record<string, SceneNodeInput> = {};
      const { cols } = ctx.format.canvas.grid;
      const [first, last] = usableRows(ctx.format);
      const top = header(ctx, nodes, [1, cols], first);
      const size = ctx.plan.hero === "none" ? "medium" : ctx.plan.hero;
      const below = hero(ctx, nodes, [1, 7], top, size, { bleed: false });
      columns(ctx, nodes, ctx.plan.columns.slice(0, 1), [8, cols], [top, below - 1], "side");
      const end = footer(ctx, nodes, last);
      columns(ctx, nodes, ctx.plan.columns.slice(1), [1, cols], [below, end]);
      return nodes;
    },
  },
  "photo-corner": {
    id: "photo-corner",
    layout: "list",
    description:
      "Title on the left with a round photo in the top-right corner, a rule, then the sections in columns. Calm and modern; good for short to medium menus with one strong dish photo.",
    formats: ["a4", "a5"],
    styles: ["clean-modern", "editorial-warm"],
    minColumns: 1,
    maxColumns: 3,
    heroes: ["small", "medium", "large"],
    build(ctx) {
      const nodes: Record<string, SceneNodeInput> = {};
      const { cols } = ctx.format.canvas.grid;
      const [first, last] = usableRows(ctx.format);
      const photoCols = 3;
      let row = header(ctx, nodes, [1, cols - photoCols], first);
      const photoRows = { small: 3, medium: 4, large: 5 }[ctx.plan.hero === "none" ? "medium" : ctx.plan.hero];
      nodes.hero = { type: "image", asset: "hero", alt: "Photo", mask: "circle", slot: slot([cols - photoCols + 1, cols], [first, first + photoRows - 1]) };
      row = Math.max(row, first + photoRows);
      row = divider(nodes, [1, cols], row);
      const end = footer(ctx, nodes, last);
      columns(ctx, nodes, ctx.plan.columns, [1, cols], [row, end]);
      return nodes;
    },
  },
  "text-only": {
    id: "text-only",
    layout: "list",
    description: "No photo: title, a rule, and the sections in columns. For long menus (25 dishes or more) or when there is no photo worth showing.",
    formats: ["a4", "a5", "table-tent", "slide"],
    styles: ALL_STYLES,
    minColumns: 1,
    maxColumns: 3,
    heroes: ["none"],
    build(ctx) {
      const nodes: Record<string, SceneNodeInput> = {};
      const { cols } = ctx.format.canvas.grid;
      const [first, last] = usableRows(ctx.format);
      let row = header(ctx, nodes, [1, cols], first);
      row = divider(nodes, [1, cols], row);
      const end = footer(ctx, nodes, last);
      columns(ctx, nodes, ctx.plan.columns, [1, cols], [row, end]);
      return nodes;
    },
  },
  stacked: {
    id: "stacked",
    layout: "list",
    description: "Centred title, an optional photo, then the chosen sections stacked in one column, notes and QR at the foot. For tall narrow formats.",
    formats: ["table-tent", "instagram-story"],
    styles: ALL_STYLES,
    minColumns: 1,
    maxColumns: 1,
    heroes: ["none", "small", "medium", "large"],
    build(ctx) {
      const nodes: Record<string, SceneNodeInput> = {};
      const { cols } = ctx.format.canvas.grid;
      const [first, last] = usableRows(ctx.format);
      let row = header(ctx, nodes, [1, cols], first, { align: "center" });
      row = ctx.plan.hero === "none" ? divider(nodes, [1, cols], row) : hero(ctx, nodes, [1, cols], row, ctx.plan.hero);
      const end = footer(ctx, nodes, last, "center");
      columns(ctx, nodes, ctx.plan.columns, [1, cols], [row, end]);
      return nodes;
    },
  },
  "post-hero": {
    id: "post-hero",
    layout: "list",
    description: "Big title, a full-bleed photo band, then one or two short sections. A social promo: pick the sections to feature, 8 dishes or fewer in total.",
    formats: ["instagram-post", "portrait-post", "instagram-story"],
    styles: ALL_STYLES,
    minColumns: 1,
    maxColumns: 2,
    heroes: ["small", "medium", "large"],
    build(ctx) {
      const nodes: Record<string, SceneNodeInput> = {};
      const { cols } = ctx.format.canvas.grid;
      const [first, last] = usableRows(ctx.format);
      let row = header(ctx, nodes, [1, cols], first);
      row = hero(ctx, nodes, [1, cols], row, ctx.plan.hero === "none" ? "medium" : ctx.plan.hero, { bleed: true });
      const end = footer(ctx, nodes, last);
      columns(ctx, nodes, ctx.plan.columns, [1, cols], [row, end]);
      return nodes;
    },
  },
  "post-split": {
    id: "post-split",
    layout: "list",
    description: "Title and subtitle on the left, a large round photo on the right, one or two short sections below. A quieter social promo, 8 dishes or fewer.",
    formats: ["instagram-post", "portrait-post"],
    styles: ["clean-modern", "editorial-warm"],
    minColumns: 1,
    maxColumns: 2,
    heroes: ["small", "medium", "large"],
    build(ctx) {
      const nodes: Record<string, SceneNodeInput> = {};
      const { cols } = ctx.format.canvas.grid;
      const [first, last] = usableRows(ctx.format);
      const photoRows = { small: 4, medium: 5, large: 6 }[ctx.plan.hero === "none" ? "medium" : ctx.plan.hero];
      nodes.title = {
        type: "text",
        role: "display",
        bind: "content:/title",
        slot: slot([1, 7], [first, first + photoRows - 2]),
        valign: "end",
        fit: { minPt: round1(ctx.style.roles.display.sizePt * ctx.format.baseScale * 0.5), maxPt: round1(ctx.style.roles.display.sizePt * ctx.format.baseScale * 1.2) },
      };
      if (ctx.menu.subtitle) nodes.label = { type: "text", role: "label", bind: "content:/subtitle", slot: slot([1, 7], [first + photoRows - 1, first + photoRows - 1]) };
      nodes.hero = { type: "image", asset: "hero", alt: "Photo", mask: "circle", slot: slot([8, cols], [first, first + photoRows - 1]) };
      const end = footer(ctx, nodes, last);
      columns(ctx, nodes, ctx.plan.columns, [1, cols], [first + photoRows, end]);
      return nodes;
    },
  },
  "poster-type": {
    id: "poster-type",
    layout: "poster",
    description:
      "Typographic poster with no photo: the business name, a very large headline, the offer in the accent colour, then details, an optional short list, the call to action and fine print, all centred. Loud and direct; for sales and announcements with little to show, and for stats, charts, steps and tables, which need the page.",
    formats: ["a4", "a5", "table-tent", "instagram-post", "portrait-post", "instagram-story", "slide"],
    styles: ALL_STYLES,
    minColumns: 0,
    maxColumns: 2,
    heroes: ["none"],
    poster: { photo: false, align: "center" },
    build: (ctx) => poster(ctx, { photo: false, align: "center" }),
  },
  "poster-band": {
    id: "poster-band",
    layout: "poster",
    description:
      "Typographic poster built around the offer: the business name, the headline, then the offer in the page colour on a full-width band of the accent colour, details, an optional short list, the call to action and fine print, all centred. For sales and deals; needs an offer line.",
    formats: ["a4", "a5", "table-tent", "instagram-post", "portrait-post", "instagram-story", "slide"],
    styles: ALL_STYLES,
    minColumns: 0,
    maxColumns: 2,
    heroes: ["none"],
    poster: { photo: false, align: "center", band: true },
    build: (ctx) => poster(ctx, { photo: false, align: "center", band: true }),
  },
  "poster-photo": {
    id: "poster-photo",
    layout: "poster",
    description:
      "Poster with a photo band under the headline: the business name, the headline, a photo, the offer, details, an optional short list, the call to action and fine print, aligned left. For events and offers with a photo worth showing; not for charts, steps, tables or more than two stats.",
    formats: ["a4", "a5", "table-tent", "instagram-post", "portrait-post", "instagram-story", "slide"],
    styles: ALL_STYLES,
    minColumns: 0,
    maxColumns: 2,
    heroes: ["small", "medium", "large"],
    poster: { photo: true, align: "start" },
    build: (ctx) => poster(ctx, { photo: true, align: "start" }),
  },
};

/** Code checks on a plan, before building: the planner gets these back as errors and retries. */
export function checkPlan(menu: MenuDocument, formatId: FormatId, styleId: string, plan: LayoutPlan, qrUrl?: string): string[] {
  const errors: string[] = [];
  const comp = COMPOSITIONS[plan.composition];
  const format = FORMATS[formatId];
  const kind = kindOf(menu);
  if (comp.layout !== kind.layout) {
    errors.push(`"${comp.id}" is for ${comp.layout === "list" ? "menus and price lists" : "posters"}, not a ${kind.name.toLowerCase()}; use one of: ${compositionsFor(formatId, styleId, kind.layout).join(", ")}`);
  } else if (!comp.formats.includes(formatId)) {
    errors.push(`Composition "${comp.id}" is not available for ${formatId}; use one of: ${compositionsFor(formatId, styleId, kind.layout).join(", ")}`);
  }
  const pages = plan.pages ?? 1;
  if (pages > format.maxPages) errors.push(`${format.name} runs to at most ${format.maxPages} page(s); the plan has ${pages}`);
  if (pages > 1 && comp.id === "offset-hero") errors.push(`"offset-hero" does not run across pages; use masthead-columns or text-only`);
  if (!comp.styles.includes(styleId)) errors.push(`Composition "${comp.id}" does not belong to the ${styleId} style`);
  const figures = posterParts(menu).figures;
  if (comp.id === "poster-photo" && figures.some((f) => f.type !== "stats" || f.ids.length > 2)) {
    errors.push(`"poster-photo" leaves too little room for this poster's ${figures.map((f) => f.type).join(" and ")}; use poster-type`);
  }
  if (comp.id === "poster-band" && !posterParts(menu).offer) errors.push(`"poster-band" is built around an offer line and this poster has none; use poster-type or poster-photo`);
  const maxCols = Math.min(comp.maxColumns, format.maxColumns + (comp.id === "offset-hero" ? 1 : 0));
  if (plan.columns.length < comp.minColumns || plan.columns.length > maxCols) {
    errors.push(`"${comp.id}" on ${formatId} takes ${comp.minColumns} to ${maxCols} columns; the plan has ${plan.columns.length}`);
  }
  if (!comp.heroes.includes(plan.hero)) errors.push(`"${comp.id}" takes a photo size of ${comp.heroes.join(" or ")}, not "${plan.hero}"`);
  if (plan.qr && !qrUrl) errors.push("The plan shows a QR code but the brief has no menu URL; set qr to false");
  if (plan.qr && !QR_CELLS[formatId]) errors.push(`${formatId} has no room for a QR code; set qr to false`);

  const summaries = new Map(summarizeSections(menu).map((s) => [s.id, s]));
  const seen = new Set<string>();
  plan.columns.forEach((ids, i) => {
    if (ids.length === 0) errors.push(`Column ${i + 1} is empty`);
    for (const id of ids) {
      const summary = summaries.get(id);
      if (!summary) errors.push(`Unknown section "${id}"; the sections are: ${[...summaries.keys()].join(", ")}`);
      else if (summary.dishes === 0) errors.push(`Section "${id}" has no available dishes to show`);
      if (seen.has(id)) errors.push(`Section "${id}" appears twice`);
      seen.add(id);
    }
  });
  if (format.role === "full-menu" && kind.layout === "list") {
    const missing = [...summaries.values()].filter((s) => s.dishes > 0 && !seen.has(s.id)).map((s) => s.id);
    if (missing.length) errors.push(`${formatId} is the full menu and must show every section; missing: ${missing.join(", ")}`);
  }
  return errors;
}

export function compositionsFor(format: FormatId, style: string, layout: "list" | "poster" = "list"): CompositionId[] {
  return COMPOSITION_IDS.filter((id) => COMPOSITIONS[id].layout === layout && COMPOSITIONS[id].formats.includes(format) && COMPOSITIONS[id].styles.includes(style));
}

/** Turns a checked plan into a scene for one format. Sizes are the format's base; the text fitter adjusts them. */
export function buildScene(args: {
  menu: MenuDocument;
  format: FormatId;
  style: StyleDefinition;
  plan: LayoutPlan;
  qrUrl?: string;
  overrides?: { paper?: string; ink?: string; accent?: string };
}): SceneInput {
  const format = FORMATS[args.format];
  const comp = COMPOSITIONS[args.plan.composition];
  const ctx: BuildContext = { menu: args.menu, format, style: args.style, plan: args.plan, qrUrl: args.qrUrl };
  let nodes: Record<string, SceneNodeInput>;
  let pages = 1;
  if ((args.plan.pages ?? 1) > 1 && comp.poster) {
    // A page sequence: each page is built as a poster of its own content, then they are joined.
    // Ids on later pages carry the page ("p2-title"); a figure split across pages shows its range.
    const contents = paginatePoster(ctx, comp.poster, Math.min(args.plan.pages!, format.maxPages));
    pages = contents.length;
    nodes = {};
    contents.forEach((page, p) => {
      const built = comp.build({ ...ctx, menu: pageDoc(args.menu, page), plan: pagePlan(args.plan, page), continued: !page.cover });
      const rename = (id: string) => (p === 0 ? id : `p${p + 1}-${id}`);
      for (const [id, node] of Object.entries(built)) {
        const placed: Record<string, unknown> = { ...node, page: p };
        if (node.type === "group") placed.children = node.children.map(rename);
        const bound = "bind" in node ? /^content:\/blocks\/([^/]+)$/.exec(node.bind) : null;
        if (bound && page.slices[bound[1]!]) placed.range = page.slices[bound[1]!];
        nodes[rename(id)] = placed as SceneNodeInput;
      }
    });
  } else if ((args.plan.pages ?? 1) > 1) {
    // A list across pages shows the whole list: the first page in the plan's composition, the rest
    // continued, a section split between pages showing its range of dishes under a repeated heading.
    const contents = paginateList(ctx, comp, Math.min(args.plan.pages!, format.maxPages));
    const k = listColumns(ctx, comp);
    pages = contents.length;
    nodes = {};
    contents.forEach((page, p) => {
      const pctx: BuildContext = { ...ctx, menu: listPageDoc(args.menu, page), plan: listPagePlan(args.menu, args.plan, page, k), continued: !page.cover };
      const built = page.cover ? comp.build(pctx) : continuedList(pctx, comp.id === "stacked" ? "center" : "start");
      const rename = (id: string) => (p === 0 ? id : `p${p + 1}-${id}`);
      for (const [id, node] of Object.entries(built)) {
        const placed: Record<string, unknown> = { ...node, page: p };
        if (node.type === "group") placed.children = node.children.map(rename);
        const section = node.type === "item-list" ? /^content:\/sections\/([^/]+)$/.exec(node.bind)?.[1] : undefined;
        if (section && page.slices[section]) placed.range = page.slices[section];
        nodes[rename(id)] = placed as SceneNodeInput;
      }
    });
  } else {
    nodes = comp.build(ctx);
  }
  const usesHero = Object.values(nodes).some((n) => n.type === "image");
  return {
    version: 1,
    id: `${args.menu.id}-${args.format}`,
    format: args.format,
    menu: args.menu.id,
    canvas: canvasFor(args.format),
    pages,
    style: { id: args.style.id, overrides: args.overrides ?? {} },
    assets: usesHero ? { hero: { src: "placeholder:Your photo here", licence: "placeholder" } } : {},
    nodes,
  };
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}
