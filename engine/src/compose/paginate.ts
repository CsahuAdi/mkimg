import type { Block, MenuDocument } from "../schema";
import { balanceColumns } from "./auto";
import { continuedList, posterNeed, posterParts, type BuildContext, type Composition, type LayoutPlan, type PosterOptions } from "./compositions";
import { summarizeSections } from "./content";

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

/** What one page of a list (a menu, a price list) that runs across pages holds. */
export interface ListPage {
  /** The first page, laid out by the plan's composition; later pages carry the title small. */
  cover: boolean;
  /** The last page holds the notes and QR code. */
  last: boolean;
  sections: string[];
  /** Sections split across pages: which of their available dishes this page shows. */
  slices: Record<string, [number, number]>;
}

const available = (menu: MenuDocument, sectionId: string) => (menu.sections[sectionId]?.order ?? []).filter((id) => menu.items[id]?.available);

/** The document one list page is built from: its sections, split ones cut to its dishes. */
export function listPageDoc(menu: MenuDocument, page: ListPage): MenuDocument {
  const sections = { ...menu.sections };
  for (const [id, [a, b]] of Object.entries(page.slices)) sections[id] = { ...sections[id]!, order: available(menu, id).slice(a, b) };
  return { ...menu, sectionOrder: page.sections, sections, notes: page.last ? menu.notes : [] };
}

/** The plan one list page is built with: its sections balanced over the plan's columns. */
export function listPagePlan(menu: MenuDocument, plan: LayoutPlan, page: ListPage, columns: number): LayoutPlan {
  const doc = listPageDoc(menu, page);
  const summaries = summarizeSections(doc).filter((s) => s.dishes > 0);
  return { ...plan, pages: 1, columns: balanceColumns(summaries, Math.max(1, Math.min(columns, summaries.length))), qr: plan.qr && page.last, hero: page.cover ? plan.hero : "none" };
}

/** Columns a list page sets its sections in. */
export function listColumns(ctx: BuildContext, comp: Composition): number {
  return Math.max(1, Math.min(ctx.plan.columns.length || 1, comp.maxColumns, ctx.format.maxColumns));
}

/**
 * Spreads a whole list over at most `target` pages: every section with dishes, in order, the first
 * page laid out by the plan's composition and the rest as continued pages. A section longer than a
 * page's column breaks between dishes, two or more each side. Heights are estimated from the style's
 * list metrics at the format's base size; the fitter settles the rest.
 */
export function paginateList(ctx: BuildContext, comp: Composition, target: number): ListPage[] {
  const layout = listLayout(ctx, comp);
  let lo = 0.05;
  let hi = 4;
  if (layout(hi).length > target) return layout(hi);
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (layout(mid).length <= target) hi = mid;
    else lo = mid;
  }
  return layout(hi);
}

/** Pages a whole list needs at its base sizes, at most `max`. */
export function listPagesNeeded(ctx: BuildContext, comp: Composition, max: number): number {
  return Math.min(max, listLayout(ctx, comp)(1).length);
}

/** Lays a list out with each page holding `f` times what it holds at the base size. */
function listLayout(ctx: BuildContext, comp: Composition): (f: number) => ListPage[] {
  const { menu, format, style } = ctx;
  const g = format.canvas.grid;
  const unitsPerPt = format.canvas.unit === "mm" ? 25.4 / 72 : 96 / 72;
  const k = format.baseScale;
  const L = style.list;
  const kc = listColumns(ctx, comp);
  const colWpt = (format.canvas.w - 2 * g.margin - (kc - 1) * g.gutter) / kc / unitsPerPt;
  const lines = (chars: number, sizePt: number) => Math.max(1, Math.ceil((chars * sizePt * k * 0.5) / colWpt));
  const itemH = (itemId: string) => {
    const item = menu.items[itemId]!;
    const prices = item.prices.map((p) => `${p.label ?? ""} ${p.amount}`).join(" / ");
    let h = lines(item.name.length + 3 + prices.length, L.itemName.sizePt) * L.itemName.sizePt * L.itemName.lineHeight + L.itemGapPt;
    if (item.desc) h += lines(item.desc.length, L.itemDesc.sizePt) * L.itemDesc.sizePt * L.itemDesc.lineHeight;
    if (item.addons.length) h += L.itemDesc.sizePt * L.itemDesc.lineHeight;
    // Ruled lists pad each dish above and below its rule; small print sizes set a little taller
    // than their nominal line (diet marks, price figures), measured at about 10%.
    if (ctx.plan.listVariant === "ruled") h += 8;
    return h * k * unitsPerPt * (format.canvas.unit === "mm" ? 1.12 : 1);
  };
  const headH = (id: string) => (menu.sections[id]!.untitled ? 0 : (L.sectionTitle.sizePt * L.sectionTitle.lineHeight + L.titleGapPt) * k * unitsPerPt);
  const pieceH = (id: string, a: number, b: number) => headH(id) + available(menu, id).slice(a, b).reduce((h, itemId) => h + itemH(itemId), 0) + format.sectionGap;

  // The height a page gives each column: built once each way, as a cover or continued page, last or not.
  const rowH = (format.canvas.h - 2 * g.margin - (g.rows - 1) * g.gutter) / g.rows;
  const sections = menu.sectionOrder.filter((id) => available(menu, id).length > 0);
  const rooms = new Map<string, number>();
  const room = (cover: boolean, last: boolean) => {
    const key = `${cover}${last}`;
    if (!rooms.has(key)) {
      const page: ListPage = { cover, last, sections: sections.slice(0, 1), slices: {} };
      const pctx = { ...ctx, menu: listPageDoc(menu, page), plan: listPagePlan(menu, ctx.plan, page, 1), continued: !cover };
      const nodes = cover ? comp.build(pctx) : continuedList(pctx, comp.id === "stacked" ? "center" : "start");
      const col = nodes.col1 as { slot?: { row: [number, number] } } | undefined;
      const n = col?.slot ? col.slot.row[1] - col.slot.row[0] + 1 : 1;
      rooms.set(key, n * rowH + (n - 1) * g.gutter);
    }
    return rooms.get(key)!;
  };

  /** Pages from index `footFrom` on keep room for the notes and QR code at their foot. */
  const run = (f: number, footFrom: number): { pages: ListPage[]; used: number[] } => {
    const pages: ListPage[] = [{ cover: true, last: false, sections: [], slices: {} }];
    const usedBy: number[] = [0];
    let used = 0;
    // Columns are filled with whole pieces, so a page holds a little under its total height.
    const capacity = (p: ListPage) => f * room(p.cover, pages.length - 1 >= footFrom) * kc * 0.9;
    const column = (p: ListPage) => f * room(p.cover, pages.length - 1 >= footFrom);
    const add = (id: string, a: number, b: number, n: number) => {
      const page = pages.at(-1)!;
      page.sections.push(id);
      if (a > 0 || b < n) page.slices[id] = [a, b];
      used += pieceH(id, a, b);
      usedBy[pages.length - 1] = used;
    };
    for (const id of sections) {
      const n = available(menu, id).length;
      let from = 0;
      while (from < n) {
        const page = pages.at(-1)!;
        const left = capacity(page) - used;
        const whole = pieceH(id, from, n);
        if (whole <= Math.min(left, column(page))) {
          add(id, from, n, n);
          break;
        }
        // The most dishes that fit here, two or more, leaving two or more for the next page.
        let take = 0;
        for (let t = n - from - 2; t >= 2; t--) {
          if (pieceH(id, from, from + t) <= Math.min(left, column(page))) {
            take = t;
            break;
          }
        }
        if (take) {
          add(id, from, from + take, n);
          from += take;
        } else if (page.sections.length === 0) {
          // Nothing fits on an empty page at this budget: it goes here whole, and overflows.
          add(id, from, n, n);
          break;
        }
        pages.push({ cover: false, last: false, sections: [], slices: {} });
        usedBy.push(0);
        used = 0;
      }
    }
    const kept = pages.map((p, i) => ({ p, u: usedBy[i] ?? 0 })).filter(({ p }) => p.sections.length > 0 || p.cover);
    kept.at(-1)!.p.last = true;
    return { pages: kept.map(({ p }) => p), used: kept.map(({ u }) => u) };
  };
  const layout = (f: number): ListPage[] => {
    const first = run(f, Infinity);
    const last = first.pages.at(-1)!;
    // The last page also holds the notes and QR code: if that leaves too little room, lay the
    // last page out again with the room it really has, which may move dishes onto a page of their own.
    if (first.used.at(-1)! <= f * room(last.cover, true) * kc * 0.9) return first.pages;
    return run(f, first.pages.length - 1).pages;
  };

  return layout;
}
