import * as z from "zod";
import { HexColor, HistoryEntry, Id } from "./common";
import { DECOR_IDS, DIVIDER_ORNAMENTS } from "../assets/ornaments";

export const Canvas = z.object({
  w: z.number().positive(),
  h: z.number().positive(),
  /** mm for print, px for social and screens. */
  unit: z.enum(["mm", "px"]),
  bleed: z.number().nonnegative().default(0),
  /** Multiplies the style's type sizes, for formats much larger or smaller than A4. */
  typeScale: z.number().positive().default(1),
  /**
   * Multiplies vertical spacing: between dishes, between sections, under section titles. Set by the
   * text fitter so a short menu fills its columns instead of leaving the bottom of the page empty.
   */
  spacing: z.number().min(1).max(3).optional(),
  /**
   * Edges a platform covers with its own UI (an Instagram story's top and bottom bars), in the canvas
   * unit. Text, lists and QR codes must stay clear of them; photos and backgrounds may run under.
   */
  safe: z
    .object({ top: z.number().nonnegative(), right: z.number().nonnegative(), bottom: z.number().nonnegative(), left: z.number().nonnegative() })
    .optional(),
  grid: z.object({
    cols: z.int().min(1).max(48),
    rows: z.int().min(1).max(64),
    gutter: z.number().nonnegative(),
    margin: z.number().nonnegative(),
  }),
});
export type Canvas = z.infer<typeof Canvas>;

export const StyleRef = z.object({
  id: z.string().min(1),
  /** At most three colours: paper, ink and accent. Muted tones and rules are mixed from them. */
  overrides: z
    .object({ paper: HexColor.optional(), ink: HexColor.optional(), accent: HexColor.optional() })
    .strict()
    .default({}),
});
export type StyleRef = z.infer<typeof StyleRef>;

export const Asset = z.object({
  /**
   * upload:<id>, brand:<id>, stock:<provider>:<id>, generated:<id> (an image model's), pattern:<name>
   * (drawn by code in the style's colours), a URL, or placeholder:<label> while no photo exists.
   */
  src: z.string().min(1),
  licence: z.enum(["user-owned", "brand-kit", "stock", "public-domain", "generated", "placeholder"]),
  credit: z.string().min(1).optional(),
  focal: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]).default([0.5, 0.5]),
  ops: z.array(z.string().min(1)).default([]),
});
export type Asset = z.infer<typeof Asset>;

const Span = z.tuple([z.int().min(1), z.int().min(1)]).refine(([a, b]) => a <= b, "A span runs from its first to its last track");

export const Slot = z.object({ col: Span, row: Span });
export type Slot = z.infer<typeof Slot>;

export const Frame = z.object({
  x: z.number(),
  y: z.number(),
  w: z.number().positive(),
  h: z.number().positive(),
  rotation: z.number().default(0),
});
export type Frame = z.infer<typeof Frame>;

/** A JSON Pointer into the content document, prefixed with "content:" (or the older "menu:"). */
export const MenuBinding = z.string().regex(/^(content|menu):\/[A-Za-z0-9_~/-]*$/, 'Bindings look like "content:/title" or "content:/sections/mains"');
export const ContentBinding = MenuBinding;
/** The pointer part of a binding: "content:/blocks/offer/text" → "/blocks/offer/text". */
export const bindingPointer = (binding: string) => binding.replace(/^(content|menu):/, "");

const nodeBase = {
  /** Which page of a page sequence (a carousel, a two-page leaflet) the node is on, from 0. */
  page: z.int().min(0).max(9).default(0),
  z: z.int().default(0),
  placement: z.enum(["auto", "manual"]).default("auto"),
  /** Auto nodes: a grid span, never pixel positions. */
  slot: Slot.optional(),
  /** Manual nodes: exact position in the canvas's unit, set by the user. */
  frame: Frame.optional(),
  /** Auto nodes only: extend past the margin to the page edge. */
  bleed: z.enum(["none", "x", "y", "all"]).default("none"),
  /** Where the content sits inside its slot or frame. */
  valign: z.enum(["start", "center", "end"]).default("start"),
  /** Properties the user changed; the AI may change any property not listed. */
  userSet: z.array(z.string().min(1)).default([]),
  /** What a manual node snapped to, such as "grid:col-1" or "node:title". */
  snapped: z.array(z.string().min(1)).default([]),
  /** Multiplies the canvas typeScale for this node's text. Set by the text fitter, or by the user ("fontSize" in userSet). */
  textScale: z.number().min(0.5).max(2).optional(),
  /** Multiplies the line height of this node's text. The text fitter tightens it, within limits, before reflowing. */
  leading: z.number().min(0.8).max(1.2).optional(),
};

export const TypeRoleName = z.enum(["display", "heading", "subheading", "body", "caption", "label"]);
export type TypeRoleName = z.infer<typeof TypeRoleName>;

export const ImageNode = z.object({
  ...nodeBase,
  type: z.literal("image"),
  asset: Id,
  fit: z.enum(["cover", "contain"]).default("cover"),
  mask: z.enum(["none", "rounded", "circle"]).default("none"),
  alt: z.string().optional(),
  /** A layer of the page colour over the image, 0 to 1: a background under text keeps its contrast. */
  wash: z.number().min(0).max(1).optional(),
});

export const TextNode = z.object({
  ...nodeBase,
  type: z.literal("text"),
  role: TypeRoleName,
  bind: MenuBinding,
  align: z.enum(["start", "center", "end"]).default("start"),
  /** accent: the style's accent colour, for an offer or a call to action. */
  /** paper: the page colour, for text on an ink or accent shape. */
  tone: z.enum(["ink", "accent", "paper"]).optional(),
  /** The final size range in points, after typeScale and textScale. The text fitter stays inside it. */
  fit: z
    .object({ minPt: z.number().positive(), maxPt: z.number().positive() })
    .refine((f) => f.minPt <= f.maxPt, "minPt must not exceed maxPt")
    .optional(),
});

/** The dishes an item list shows when its section runs across pages: available dishes, first to past last. */
const ItemRange = z
  .tuple([z.int().min(0), z.int().min(1)])
  .refine(([a, b]) => a < b, "A range runs from its first index to past its last")
  .optional();

export const ItemListNode = z.object({
  ...nodeBase,
  type: z.literal("item-list"),
  bind: MenuBinding.refine((b) => /^(content|menu):\/sections\/[^/]+$/.test(b), 'Item lists bind to one section: "content:/sections/<id>"'),
  variant: z.enum(["dotted-leader", "ruled", "stacked"]).default("dotted-leader"),
  showHeading: z.boolean().default(true),
  columns: z.int().min(1).max(4).default(1),
  /** A section split across pages shows these of its available dishes; its heading repeats. */
  range: ItemRange,
});

export const ShapeNode = z.object({
  ...nodeBase,
  type: z.literal("shape"),
  shape: z.enum(["rect", "ellipse"]).default("rect"),
  fill: z.enum(["paper", "ink", "accent", "muted"]),
});

export const DividerNode = z.object({
  ...nodeBase,
  type: z.literal("divider"),
  orientation: z.enum(["horizontal", "vertical"]).default("horizontal"),
});

export const GroupNode = z.object({
  ...nodeBase,
  type: z.literal("group"),
  /** Children are laid out inside the group; their own slot and frame are ignored. */
  children: z.array(Id).min(1),
  direction: z.enum(["column", "row"]).default("column"),
  gap: z.number().nonnegative().default(0),
});

export const QrNode = z.object({
  ...nodeBase,
  type: z.literal("qr"),
  url: z.url(),
  label: z.string().min(1).optional(),
});

const BlockBinding = MenuBinding.refine((b) => /^(content|menu):\/blocks\/[^/]+$/.test(b), 'Figures bind to one block: "content:/blocks/<id>"');
/** Same as a text node's: the final size range of the figure, in points. */
const FitRange = z
  .object({ minPt: z.number().positive(), maxPt: z.number().positive() })
  .refine((f) => f.minPt <= f.maxPt, "minPt must not exceed maxPt");

/**
 * The part of a figure a node shows when the figure runs across pages: rows (a chart, a table) or
 * items (steps) from the first index up to, not including, the second. Absent: all of them.
 */
const Range = z
  .tuple([z.int().min(0), z.int().min(1)])
  .refine(([a, b]) => a < b, "A range runs from its first index to past its last")
  .optional();

/** A key figure, large, with what it counts below it. The figure is set in the display face. */
export const StatNode = z.object({
  ...nodeBase,
  type: z.literal("stat"),
  bind: BlockBinding,
  align: z.enum(["start", "center", "end"]).default("start"),
  fit: FitRange.optional(),
});

/** Horizontal bars drawn from a chart block: one colour, from a zero baseline, each value at its bar's tip. */
export const ChartNode = z.object({
  ...nodeBase,
  type: z.literal("chart"),
  bind: BlockBinding,
  variant: z.enum(["bars"]).default("bars"),
  showTitle: z.boolean().default(true),
  range: Range,
});

/** A numbered list from a steps block. */
export const StepsNode = z.object({
  ...nodeBase,
  type: z.literal("steps"),
  bind: BlockBinding,
  showTitle: z.boolean().default(true),
  /** Numbering carries on from the page before: the first item shown is number range[0] + 1. */
  range: Range,
});

/** A table from a table block. */
export const TableNode = z.object({
  ...nodeBase,
  type: z.literal("table"),
  bind: BlockBinding,
  showTitle: z.boolean().default(true),
  /** Body rows only; the header row repeats on every page. */
  range: Range,
});

export const SceneNode = z.discriminatedUnion("type", [ImageNode, TextNode, ItemListNode, ShapeNode, DividerNode, GroupNode, QrNode, StatNode, ChartNode, StepsNode, TableNode]);
export type SceneNode = z.infer<typeof SceneNode>;
export type NodeOf<T extends SceneNode["type"]> = Extract<SceneNode, { type: T }>;

/** One per format. Layout lives here; content lives in the menu document it points to. */
export const Scene = z
  .object({
    version: z.literal(1),
    id: Id,
    /** For example a4, table-tent, instagram-post. */
    format: z.string().min(1),
    menu: Id,
    canvas: Canvas,
    /** Pages in the sequence, each the canvas size: a carousel, slides, or both sides of a leaflet. */
    pages: z.int().min(1).max(10).default(1),
    /** What the owner chose for this format's layout. Laying it out again, after a content change, keeps it. */
    chosen: z.object({ composition: z.string().min(1).optional(), pages: z.int().min(1).max(10).optional() }).strict().optional(),
    style: StyleRef,
    /** Ornaments the owner chose for every format: the page decor and the dividers' motif. Left out, rules choose. */
    decor: z.object({ page: z.enum(DECOR_IDS).optional(), divider: z.enum(DIVIDER_ORNAMENTS).optional() }).strict().optional(),
    assets: z.record(Id, Asset).default({}),
    nodes: z.record(Id, SceneNode),
    history: z.array(HistoryEntry).default([]),
  })
  .superRefine((scene, ctx) => {
    const { cols, rows } = scene.canvas.grid;
    const grouped = new Set(Object.values(scene.nodes).flatMap((n) => (n.type === "group" ? n.children : [])));
    const childOf = new Map<string, string>();
    for (const [id, node] of Object.entries(scene.nodes)) {
      const path = ["nodes", id];
      // A group places its children itself, so they need no slot or frame of their own.
      if (node.placement === "auto" && !node.slot && !grouped.has(id)) {
        ctx.addIssue({ code: "custom", path, message: "Auto nodes need a grid slot" });
      }
      if (node.placement === "manual" && !node.frame && !grouped.has(id)) {
        ctx.addIssue({ code: "custom", path, message: "Manual nodes need a frame" });
      }
      if (node.page >= scene.pages) {
        ctx.addIssue({ code: "custom", path: [...path, "page"], message: `Page ${node.page + 1} is past the scene's ${scene.pages} page(s)` });
      }
      if (node.slot && (node.slot.col[1] > cols || node.slot.row[1] > rows)) {
        ctx.addIssue({ code: "custom", path: [...path, "slot"], message: `Slot runs past the ${cols} × ${rows} grid` });
      }
      if (node.type === "image" && !scene.assets[node.asset]) {
        ctx.addIssue({ code: "custom", path: [...path, "asset"], message: `Unknown asset "${node.asset}"` });
      }
      if (node.type === "group") {
        for (const child of node.children) {
          if (!scene.nodes[child]) {
            ctx.addIssue({ code: "custom", path: [...path, "children"], message: `Unknown node "${child}"` });
          } else if (child === id) {
            ctx.addIssue({ code: "custom", path: [...path, "children"], message: "A group cannot contain itself" });
          } else if (scene.nodes[child]!.page !== node.page) {
            ctx.addIssue({ code: "custom", path: [...path, "children"], message: `Node "${child}" is on another page than its group` });
          } else if (childOf.has(child)) {
            ctx.addIssue({ code: "custom", path: [...path, "children"], message: `Node "${child}" is already in group "${childOf.get(child)}"` });
          } else {
            childOf.set(child, id);
          }
        }
      }
    }
    // Groups nested inside each other must not loop.
    for (const start of childOf.keys()) {
      const visited = new Set<string>([start]);
      let parent = childOf.get(start);
      while (parent) {
        if (visited.has(parent)) {
          ctx.addIssue({ code: "custom", path: ["nodes", start], message: "Groups contain each other in a loop" });
          break;
        }
        visited.add(parent);
        parent = childOf.get(parent);
      }
    }
  });
export type Scene = z.infer<typeof Scene>;
export type SceneInput = z.input<typeof Scene>;
