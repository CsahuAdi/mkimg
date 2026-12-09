import type { Canvas } from "../schema";

/** The formats v1 can compose. Each is its own scene, sharing the project's menu document. */
export const FORMAT_IDS = ["a4-menu", "a5-card", "table-tent", "instagram-post", "instagram-story"] as const;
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
  /** Rows kept clear of platform UI, at the top and bottom (Instagram stories). */
  safeRows: [number, number];
  /** Space between stacked sections, in the canvas unit. */
  sectionGap: number;
}

export const FORMATS: Record<FormatId, FormatSpec> = {
  "a4-menu": {
    id: "a4-menu",
    name: "A4 menu (210 × 297 mm)",
    canvas: { w: 210, h: 297, unit: "mm", bleed: 3, grid: { cols: 12, rows: 24, gutter: 4, margin: 14 } },
    baseScale: 1,
    role: "full-menu",
    maxColumns: 3,
    safeRows: [0, 0],
    sectionGap: 7,
  },
  "a5-card": {
    id: "a5-card",
    name: "A5 card (148 × 210 mm)",
    canvas: { w: 148, h: 210, unit: "mm", bleed: 3, grid: { cols: 8, rows: 18, gutter: 3.5, margin: 11 } },
    baseScale: 1,
    role: "promo",
    maxColumns: 2,
    safeRows: [0, 0],
    sectionGap: 6,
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
  },
  "instagram-post": {
    id: "instagram-post",
    name: "Instagram post (1080 × 1080 px)",
    canvas: { w: 1080, h: 1080, unit: "px", bleed: 0, grid: { cols: 12, rows: 12, gutter: 24, margin: 72 } },
    baseScale: 2.4,
    role: "promo",
    maxColumns: 2,
    safeRows: [0, 0],
    sectionGap: 48,
  },
  "instagram-story": {
    id: "instagram-story",
    name: "Instagram story (1080 × 1920 px)",
    canvas: { w: 1080, h: 1920, unit: "px", bleed: 0, safe: { top: 250, right: 0, bottom: 250, left: 0 }, grid: { cols: 6, rows: 20, gutter: 24, margin: 72 } },
    baseScale: 2.4,
    role: "promo",
    maxColumns: 1,
    // Instagram draws its own UI over about the top and bottom 250 px (canvas.safe). Layouts keep
    // three 66 px rows clear at each end, which with the margin is more than that.
    safeRows: [3, 3],
    sectionGap: 48,
  },
};

export function canvasFor(format: FormatId): Canvas {
  const spec = FORMATS[format];
  return { ...structuredClone(spec.canvas), typeScale: spec.baseScale };
}
