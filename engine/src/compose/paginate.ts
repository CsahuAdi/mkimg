import type { Block, MenuDocument } from "../schema";
import { posterNeed, posterParts, type BuildContext, type LayoutPlan, type PosterOptions } from "./compositions";

/** What one page of a sequence holds. */
export interface PageContent {
  /** The first page: business name, kickers, headline, photo and offer. Later pages carry the name small. */
  cover: boolean;
  /** Blocks on this page, in the document's order. */
  blocks: string[];
  /** Figures split across pages: the rows (a chart, a table) or items (steps) this page shows. */
  slices: Record<string, [number, number]>;
  /** The poster's item list (the plan's columns). */
  list: boolean;
  notes: boolean;
  qr: boolean;
}

/** Parts that flow from page to page, in the order a poster stacks them. */
type Unit =
  | { kind: "block"; id: string }
  /** Stats split between them, never inside one. */
  | { kind: "stats"; ids: string[] }
  | { kind: "rows"; id: string; from: number; to: number }
  | { kind: "list" };

/** A split leaves at least this many rows or items on each side, so no page holds an orphan. */
const MIN_PIECE = 2;

/** The document one page is built from: its own blocks, figures cut to its rows. */
export function pageDoc(menu: MenuDocument, page: PageContent): MenuDocument {
  const blocks: Record<string, Block> = { ...menu.blocks };
  for (const [id, [a, b]] of Object.entries(page.slices)) {
    const block = blocks[id];
    if (!block) continue;
    if (block.type === "chart" || block.type === "table") blocks[id] = { ...block, rows: block.rows.slice(a, b) } as Block;
    else if (block.type === "steps") blocks[id] = { ...block, items: block.items.slice(a, b) };
  }
  const on = new Set(page.blocks);
  return { ...menu, blockOrder: menu.blockOrder.filter((id) => on.has(id)), blocks, notes: page.notes ? menu.notes : [] };
}

/** The plan one page is built with: the list, QR code and photo only where this page has them. */
export function pagePlan(plan: LayoutPlan, page: PageContent): LayoutPlan {
  return { ...plan, pages: 1, columns: page.list ? plan.columns : [], qr: plan.qr && page.qr, hero: page.cover ? plan.hero : "none" };
}

const sizeOf = (block: Block | undefined): number =>
  block?.type === "chart" || block?.type === "table" ? block.rows.length : block?.type === "steps" ? block.items.length : 1;

/**
 * Spreads a poster's content over at most `target` pages, as evenly as it will go: the first page
 * leads with the headline, the content flows in the poster's order (figures split between rows
 * where they must), and the call to action, QR code and fine print close the last page.
 * Nothing is dropped; if the target is too few pages, the last ones hold more than they have room for
 * and the fitter says so.
 */
export function paginatePoster(ctx: BuildContext, opts: PosterOptions, target: number): PageContent[] {
  const menu = ctx.menu;
  const parts = posterParts(menu);
  const cover: PageContent = { cover: true, blocks: [...parts.kickers, ...(parts.headline ? [parts.headline] : []), ...(parts.offer ? [parts.offer] : [])], slices: {}, list: false, notes: false, qr: false };
  const flow: Unit[] = [];
  for (const f of parts.figures) {
    if (f.type === "stats") flow.push({ kind: "stats", ids: f.ids });
    else flow.push({ kind: "rows", id: f.id, from: 0, to: sizeOf(menu.blocks[f.id]) });
  }
  for (const id of parts.details) flow.push({ kind: "block", id });
  if (ctx.plan.columns.length) flow.push({ kind: "list" });
  const closing = { blocks: [...(parts.cta ? [parts.cta] : []), ...parts.fine], notes: menu.notes.length > 0, qr: ctx.plan.qr };

  const need = (page: PageContent) =>
    posterNeed({ ...ctx, menu: pageDoc(menu, page), plan: pagePlan(ctx.plan, page), continued: !page.cover }, opts).need;
  const empty = (page: PageContent) => !page.cover && page.blocks.length === 0 && !page.list;
  const withUnit = (page: PageContent, unit: Unit): PageContent => {
    const next: PageContent = { ...page, blocks: [...page.blocks], slices: { ...page.slices } };
    if (unit.kind === "block") next.blocks.push(unit.id);
    else if (unit.kind === "stats") next.blocks.push(...unit.ids);
    else if (unit.kind === "list") next.list = true;
    else {
      next.blocks.push(unit.id);
      if (unit.from > 0 || unit.to < sizeOf(menu.blocks[unit.id])) next.slices[unit.id] = [unit.from, unit.to];
    }
    return next;
  };
  /** The unit cut in two after `k` of its pieces, or undefined if it cannot be cut there. */
  const cut = (unit: Unit, k: number): [Unit, Unit] | undefined => {
    if (unit.kind === "stats" && k >= MIN_PIECE && unit.ids.length - k >= MIN_PIECE) return [{ ...unit, ids: unit.ids.slice(0, k) }, { ...unit, ids: unit.ids.slice(k) }];
    if (unit.kind === "rows" && k >= MIN_PIECE && unit.to - unit.from - k >= MIN_PIECE) return [{ ...unit, to: unit.from + k }, { ...unit, from: unit.from + k }];
    return undefined;
  };
  const pieces = (unit: Unit) => (unit.kind === "stats" ? unit.ids.length : unit.kind === "rows" ? unit.to - unit.from : 1);

  const layout = (budget: number): PageContent[] => {
    const pages: PageContent[] = [cover];
    const fits = (page: PageContent) => need(page) <= budget;
    const fresh = (): PageContent => ({ cover: false, blocks: [], slices: {}, list: false, notes: false, qr: false });
    for (const unit of flow) {
      let rest: Unit | undefined = unit;
      while (rest) {
        const cur = pages.at(-1)!;
        const whole = withUnit(cur, rest);
        if (fits(whole)) {
          pages[pages.length - 1] = whole;
          break;
        }
        // The most of it this page takes, then the rest on the next.
        let placed = false;
        for (let k = pieces(rest) - 1; k >= 1; k--) {
          const split = cut(rest, k);
          if (!split) continue;
          const partial = withUnit(cur, split[0]);
          if (fits(partial)) {
            pages[pages.length - 1] = partial;
            rest = split[1];
            placed = true;
            break;
          }
        }
        if (placed) {
          pages.push(fresh());
          continue;
        }
        if (empty(cur)) {
          // Too big for a page of its own at this budget: it goes here whole, and overflows.
          pages[pages.length - 1] = whole;
          break;
        }
        pages.push(fresh());
      }
    }
    const last = pages.at(-1)!;
    const closed: PageContent = { ...last, blocks: [...last.blocks, ...closing.blocks], notes: closing.notes, qr: closing.qr };
    const hasClosing = closing.blocks.length > 0 || closing.notes || closing.qr;
    if (!hasClosing || fits(closed) || empty(last)) pages[pages.length - 1] = closed;
    else pages.push({ ...fresh(), blocks: [...closing.blocks], notes: closing.notes, qr: closing.qr });
    // A trailing empty page (all content fit before it) is dropped.
    return pages.filter((p, i) => i === 0 || !empty(p) || p.notes || p.qr || p.blocks.length > 0);
  };

  // The smallest budget that keeps to the target spreads the content most evenly.
  const everything = need({ ...cover, blocks: [...menu.blockOrder], list: ctx.plan.columns.length > 0, notes: closing.notes, qr: closing.qr });
  let lo = 1;
  let hi = Math.max(everything, 1);
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (layout(mid).length <= target) hi = mid;
    else lo = mid + 1;
  }
  return layout(lo);
}

/** Pages a poster needs at its base sizes, at most `max`: where the rule-based planner starts. */
export function pagesNeeded(ctx: BuildContext, opts: PosterOptions, max: number): number {
  const rows = posterNeed(ctx, opts).rows;
  for (let n = 1; n <= max; n++) {
    const pages = paginatePoster(ctx, opts, n);
    if (pages.length <= n && pages.every((p) => posterNeed({ ...ctx, menu: pageDoc(ctx.menu, p), plan: pagePlan(ctx.plan, p), continued: !p.cover }, opts).need <= rows)) return n;
  }
  return max;
}
