import type { MenuDocument } from "../schema";
import { kindOf } from "../kinds";
import { compositionsFor, posterParts, type CompositionId, type LayoutPlan } from "./compositions";
import { summarizeSections, type SectionSummary } from "./content";
import { FORMATS, type FormatId } from "./formats";

/** Printed lines (headings, dishes, add-ons) a promo shows at most: posts and cards are read at a glance. */
export const PROMO_LINES: Partial<Record<FormatId, number>> = { "instagram-post": 8, "portrait-post": 10, "instagram-story": 10, a5: 22, "table-tent": 14, slide: 24 };

/**
 * Splits sections, in reading order, into `k` columns so the longest column is as short as possible.
 * Each section also costs one line of gap.
 */
export function balanceColumns(sections: SectionSummary[], k: number): string[][] {
  const n = sections.length;
  k = Math.max(1, Math.min(k, n));
  const cost = sections.map((s) => s.lines + 1);
  const prefix = [0];
  for (const c of cost) prefix.push(prefix.at(-1)! + c);
  const span = (i: number, j: number) => prefix[j]! - prefix[i]!;
  // best[c][i]: the smallest possible longest column for the first i sections in c columns.
  const best: number[][] = Array.from({ length: k + 1 }, () => Array(n + 1).fill(Infinity));
  const cut: number[][] = Array.from({ length: k + 1 }, () => Array(n + 1).fill(0));
  best[0]![0] = 0;
  for (let c = 1; c <= k; c++) {
    for (let i = 1; i <= n; i++) {
      for (let j = c - 1; j < i; j++) {
        const v = Math.max(best[c - 1]![j]!, span(j, i));
        if (v < best[c]![i]!) {
          best[c]![i] = v;
          cut[c]![i] = j;
        }
      }
    }
  }
  const result: string[][] = [];
  let i = n;
  for (let c = k; c >= 1; c--) {
    const j = cut[c]![i]!;
    result.unshift(sections.slice(j, i).map((s) => s.id));
    i = j;
  }
  return result.filter((col) => col.length > 0);
}

/** Picks sections for a promo, in menu order, up to the format's line budget; at least one section. */
export function promoSections(sections: SectionSummary[], format: FormatId): SectionSummary[] {
  const budget = PROMO_LINES[format] ?? Infinity;
  const withDishes = sections.filter((s) => s.dishes > 0);
  const picked: SectionSummary[] = [];
  let total = 0;
  for (const s of withDishes) {
    if (total + s.lines > budget) continue;
    picked.push(s);
    total += s.lines;
  }
  if (picked.length === 0) {
    const smallest = [...withDishes].sort((a, b) => a.lines - b.lines)[0];
    if (smallest) picked.push(smallest);
  }
  return picked;
}

const PREFERENCE: CompositionId[] = ["masthead-columns", "photo-corner", "stacked", "post-hero", "post-split", "offset-hero", "text-only"];

/**
 * A rule-based plan: the fallback when the planner cannot produce a valid one, and the
 * baseline the planner is measured against.
 */
export function defaultPlan(menu: MenuDocument, format: FormatId, style: string, opts: { composition?: CompositionId; qrUrl?: string } = {}): LayoutPlan {
  if (kindOf(menu).layout === "poster") return defaultPosterPlan(menu, format, style, opts);
  const spec = FORMATS[format];
  const all = summarizeSections(menu).filter((s) => s.dishes > 0);
  const sections = spec.role === "full-menu" ? all : promoSections(all, format);
  const dishes = sections.reduce((n, s) => n + s.dishes, 0);
  const allowed = compositionsFor(format, style);
  const composition =
    opts.composition ??
    (format === "a4" && dishes >= 25 ? "text-only" : PREFERENCE.find((id) => allowed.includes(id) && id !== "text-only" && id !== "offset-hero") ?? allowed[0]!);
  const lines = sections.reduce((n, s) => n + s.lines + 1, 0);
  // Price variants make lines wide, so they get fewer, wider columns.
  const wide = sections.some((s) => s.hasVariants);
  let k = Math.min(spec.maxColumns, format === "a4" ? (lines > (wide ? 80 : 55) ? 3 : 2) : lines > 14 && !wide ? 2 : 1);
  if (composition === "stacked") k = 1;
  if (sections.length === 0) throw new Error(`Menu "${menu.id}" has no dishes to show`);
  let columns: string[][];
  if (composition === "offset-hero") {
    // The shortest section sits beside the photo; the rest run below in balanced columns.
    const side = [...sections].sort((a, b) => a.lines - b.lines)[0]!;
    const rest = sections.filter((s) => s !== side);
    columns = [[side.id], ...balanceColumns(rest, Math.min(rest.length, k))];
  } else {
    columns = balanceColumns(sections, Math.min(k, sections.length));
  }
  const photo = composition === "text-only" ? "none" : dishes > 20 ? "small" : "medium";
  const qr = Boolean(opts.qrUrl) && ["a4", "a5", "table-tent"].includes(format);
  return {
    composition,
    columns,
    hero: photo,
    listVariant: style === "clean-modern" && dishes <= 12 ? "ruled" : "dotted-leader",
    qr,
    rationale: "Rule-based default",
  };
}

/**
 * Posters: a photo band unless the format is narrow and the poster already carries an offer and a
 * list, and the list cut to what a poster shows at a glance.
 */
function defaultPosterPlan(menu: MenuDocument, format: FormatId, style: string, opts: { composition?: CompositionId; qrUrl?: string }): LayoutPlan {
  const parts = posterParts(menu);
  const sections = promoSections(summarizeSections(menu).filter((s) => s.dishes > 0), format).filter((s) => s.lines <= (PROMO_LINES[format] ?? 20));
  const busy = Boolean(parts.offer) && sections.length > 0 && parts.details.length > 1;
  const allowed = compositionsFor(format, style, "poster");
  // A sale leads with its offer on a band; other posters with a photo unless the page is busy.
  // Figures carry a page of their own: a photo beside them only takes their room.
  const crowded = (busy && (format === "table-tent" || format === "instagram-post" || format === "slide")) || parts.figures.length > 0;
  const composition = opts.composition ?? (menu.kind === "offer" && parts.offer ? "poster-band" : crowded ? "poster-type" : "poster-photo");
  const k = sections.length > 1 && FORMATS[format].maxColumns > 1 ? 2 : 1;
  return {
    composition: allowed.includes(composition) ? composition : allowed[0]!,
    columns: sections.length ? balanceColumns(sections, Math.min(k, sections.length)) : [],
    hero: composition !== "poster-photo" ? "none" : sections.length || parts.details.length > 2 ? "small" : "medium",
    listVariant: "dotted-leader",
    qr: Boolean(opts.qrUrl) && ["a4", "a5", "table-tent"].includes(format),
    rationale: "Rule-based default",
  };
}
