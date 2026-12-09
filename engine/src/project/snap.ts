import type { Canvas } from "../schema";

/** A rectangle in the canvas unit (mm or px), from the page's top-left corner. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A line a dragged edge or centre can snap to. */
export interface SnapLine {
  axis: "x" | "y";
  at: number;
  /** What it is, as stored in a node's `snapped`: "page:edge", "margin", "grid:col-3", "node:title". */
  label: string;
}

/** Which edges a drag moves: all of them for a move, one or two for a resize handle. */
export type Handle = "move" | "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export interface SnapResult {
  rect: Rect;
  /** Labels of the lines it snapped to, at most one per axis. */
  snapped: string[];
  /** The lines to draw while dragging. */
  guides: SnapLine[];
}

/**
 * Every line on a page worth snapping to: page edges and centre, margins, grid column and row
 * edges, and the edges and centres of the other elements.
 */
export function snapLines(canvas: Pick<Canvas, "w" | "h" | "grid">, others: Record<string, Rect>): SnapLine[] {
  const { w, h } = canvas;
  const { cols, rows, gutter, margin } = canvas.grid;
  const lines: SnapLine[] = [
    { axis: "x", at: 0, label: "page:edge" },
    { axis: "x", at: w, label: "page:edge" },
    { axis: "x", at: w / 2, label: "page:centre" },
    { axis: "y", at: 0, label: "page:edge" },
    { axis: "y", at: h, label: "page:edge" },
    { axis: "y", at: h / 2, label: "page:centre" },
  ];
  const tracks = (axis: "x" | "y", length: number, count: number, name: "col" | "row") => {
    const size = (length - 2 * margin - (count - 1) * gutter) / count;
    for (let i = 0; i < count; i++) {
      const start = margin + i * (size + gutter);
      // Columns are named, as the properties panel says them; the outer rows are the top and bottom margins.
      lines.push({ axis, at: start, label: name === "row" && i === 0 ? "margin" : `grid:${name}-${i + 1}` });
      lines.push({ axis, at: start + size, label: name === "row" && i === count - 1 ? "margin" : `grid:${name}-${i + 1}-end` });
    }
  };
  tracks("x", w, cols, "col");
  tracks("y", h, rows, "row");
  for (const [id, r] of Object.entries(others)) {
    const label = `node:${id}`;
    lines.push(
      { axis: "x", at: r.x, label },
      { axis: "x", at: r.x + r.w, label },
      { axis: "x", at: r.x + r.w / 2, label },
      { axis: "y", at: r.y, label },
      { axis: "y", at: r.y + r.h, label },
      { axis: "y", at: r.y + r.h / 2, label },
    );
  }
  return lines;
}

/** Elements and page features win ties over grid lines: they are what the eye lines things up with. */
const rank = (label: string) => (label.startsWith("node:") ? 0 : label.startsWith("grid:") ? 2 : 1);

/**
 * Snaps a dragged rectangle. A move keeps its size and may snap its start edge, end edge or
 * centre on each axis; a resize snaps only the edges its handle drags. `threshold` is in the
 * canvas unit (callers convert a few screen pixels at the current zoom).
 */
export function snapRect(rect: Rect, handle: Handle, lines: SnapLine[], threshold: number, minSize = 1): SnapResult {
  const out = { ...rect };
  const snapped: string[] = [];
  const guides: SnapLine[] = [];

  for (const axis of ["x", "y"] as const) {
    const pos = axis === "x" ? "x" : "y";
    const len = axis === "x" ? "w" : "h";
    const startEdge = axis === "x" ? "w" : "n";
    const endEdge = axis === "x" ? "e" : "s";
    const moves = handle === "move";
    const dragsStart = moves || handle.includes(startEdge);
    const dragsEnd = moves || handle.includes(endEdge);
    if (!dragsStart && !dragsEnd) continue;

    // Candidate points on the rectangle, and how each would change it.
    const points: { at: number; apply: (line: number) => void }[] = [];
    if (moves) {
      points.push({ at: out[pos], apply: (l) => (out[pos] = l) });
      points.push({ at: out[pos] + out[len], apply: (l) => (out[pos] = l - out[len]) });
      points.push({ at: out[pos] + out[len] / 2, apply: (l) => (out[pos] = l - out[len] / 2) });
    } else {
      if (dragsStart) {
        const end = out[pos] + out[len];
        points.push({ at: out[pos], apply: (l) => ((out[pos] = Math.min(l, end - minSize)), (out[len] = end - out[pos])) });
      }
      if (dragsEnd) points.push({ at: out[pos] + out[len], apply: (l) => (out[len] = Math.max(minSize, l - out[pos])) });
    }

    let best: { line: SnapLine; point: (typeof points)[number]; d: number } | undefined;
    for (const line of lines) {
      if (line.axis !== axis) continue;
      for (const point of points) {
        const d = Math.abs(line.at - point.at);
        if (d > threshold) continue;
        if (!best || d < best.d - 1e-9 || (Math.abs(d - best.d) < 1e-9 && rank(line.label) < rank(best.line.label))) best = { line, point, d };
      }
    }
    if (best) {
      best.point.apply(best.line.at);
      snapped.push(best.line.label);
      guides.push(best.line);
    }
  }
  return { rect: round(out), snapped: [...new Set(snapped)], guides };
}

const round = (r: Rect): Rect => ({ x: r2(r.x), y: r2(r.y), w: r2(r.w), h: r2(r.h) });
const r2 = (v: number) => Math.round(v * 100) / 100;

/** "Snapped to grid column 1 and the title": the properties panel's sentence for `snapped`. */
export function describeSnapped(snapped: string[], names: (nodeId: string) => string = (id) => id): string | undefined {
  const parts = snapped.map((s) => {
    if (s === "margin") return "the margin";
    if (s === "page:edge") return "the page edge";
    if (s === "page:centre") return "the page centre";
    const grid = s.match(/^grid:(col|row)-(\d+)(-end)?$/);
    if (grid) return `grid ${grid[1] === "col" ? "column" : "row"} ${grid[2]}`;
    if (s.startsWith("node:")) return `the ${names(s.slice(5))}`;
    return s;
  });
  if (parts.length === 0) return undefined;
  return `Snapped to ${parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`}`;
}
