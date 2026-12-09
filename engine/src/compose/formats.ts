import type { Canvas } from "../schema";

/** The formats v1 can compose. Each is its own scene, sharing the project's menu document. */
export const FORMAT_IDS = ["a4", "a5", "table-tent", "instagram-post", "portrait-post", "instagram-story", "slide"] as const;
export type FormatId = (typeof FORMAT_IDS)[number];

export interface FormatSpec {
  id: FormatId;
  name: string;
  canvas: Omit<Canvas, "typeScale">;
  /** The style's own sizes are designed for print; social canvases scale them up. The fitter grows from here. */
  baseScale: number;
  /** The full menu must show every section; a promo may show a selection. */
  role: "full-menu" | "promo";
  maxColumns: number;
  /** The most pages content may run across: both sides of a sheet, a carousel, a short deck. */
  maxPages: number;
  /** Rows kept clear of platform UI, at the top and bottom (Instagram stories). */
  safeRows: [number, number];
  /** Space between stacked sections, in the canvas unit. */
  sectionGap: number;
}

export const FORMATS: Record<FormatId, FormatSpec> = {
  "a4": {
    id: "a4",
    name: "A4 page (210 × 297 mm)",
    canvas: { w: 210, h: 297, unit: "mm", bleed: 3, grid: { cols: 12, rows: 24, gutter: 4, margin: 14 } },
    baseScale: 1,
    role: "full-menu",
    maxColumns: 3,
    safeRows: [0, 0],
    sectionGap: 7,
    maxPages: 2,
  },
  "a5": {
    id: "a5",
    name: "A5 flyer (148 × 210 mm)",
    canvas: { w: 148, h: 210, unit: "mm", bleed: 3, grid: { cols: 8, rows: 18, gutter: 3.5, margin: 11 } },
    baseScale: 1,
    role: "promo",
    maxColumns: 2,
    safeRows: [0, 0],
    sectionGap: 6,
    maxPages: 2,
  },
  "table-tent": {
    id: "table-tent",
    name: "Table tent panel (99 × 210 mm)",
    canvas: { w: 99, h: 210, unit: "mm", bleed: 3, grid: { cols: 6, rows: 20, gutter: 3, margin: 9 } },
    baseScale: 1,
    role: "promo",
    maxColumns: 1,
    safeRows: [0, 0],
    sectionGap: 5,
    maxPages: 1,
  },
  "instagram-post": {
    id: "instagram-post",
    name: "Square post (1080 × 1080 px)",
    canvas: { w: 1080, h: 1080, unit: "px", bleed: 0, grid: { cols: 12, rows: 12, gutter: 24, margin: 72 } },
    baseScale: 2.4,
    role: "promo",
    maxColumns: 2,
    safeRows: [0, 0],
    sectionGap: 48,
    maxPages: 10,
  },
  "portrait-post": {
    id: "portrait-post",
    name: "Portrait post (1080 × 1350 px)",
    canvas: { w: 1080, h: 1350, unit: "px", bleed: 0, grid: { cols: 12, rows: 15, gutter: 24, margin: 72 } },
    baseScale: 2.4,
    role: "promo",
    maxColumns: 2,
    safeRows: [0, 0],
    sectionGap: 48,
    maxPages: 10,
  },
  "instagram-story": {
    id: "instagram-story",
    name: "Story (1080 × 1920 px)",
    canvas: { w: 1080, h: 1920, unit: "px", bleed: 0, safe: { top: 250, right: 0, bottom: 250, left: 0 }, grid: { cols: 6, rows: 20, gutter: 24, margin: 72 } },
    baseScale: 2.4,
    role: "promo",
    maxColumns: 1,
    // Instagram draws its own UI over about the top and bottom 250 px (canvas.safe). Layouts keep
    // three 66 px rows clear at each end, which with the margin is more than that.
    safeRows: [3, 3],
    sectionGap: 48,
    maxPages: 10,
  },
  slide: {
    id: "slide",
    name: "Slide (1920 × 1080 px)",
    // A presentation, a report or a screen: wide, so type is sized to its height like a square post.
    canvas: { w: 1920, h: 1080, unit: "px", bleed: 0, grid: { cols: 16, rows: 12, gutter: 24, margin: 96 } },
    baseScale: 2.4,
    role: "promo",
    maxColumns: 3,
    safeRows: [0, 0],
    sectionGap: 40,
    maxPages: 10,
  },
};

/** Ids the formats had before they were named by shape rather than by menu: saved work still opens. */
const LEGACY_IDS: Record<string, FormatId> = { "a4-menu": "a4", "a5-card": "a5" };

/** A format id as stored anywhere, old or new, as the current id. Unknown ids pass through unchanged. */
export function formatId(id: string): string {
  return LEGACY_IDS[id] ?? id;
}

export function canvasFor(format: FormatId): Canvas {
  const spec = FORMATS[format];
  return { ...structuredClone(spec.canvas), typeScale: spec.baseScale };
}
