import { kindOf } from "../kinds";
import type { MenuDocument, Scene } from "../schema";
import type { StockLibrary, StockResult, StockSource } from "./stock";
import type { AssetRecord, AssetStore } from "./store";

/**
 * A picture in every design. The brief says what the photo should show (a scene, place, season or
 * ingredients, never one of the owner's named dishes or products); stock is searched for it, and
 * the one that fits every format's photo slot best goes in before the owner first sees the design.
 */

/** A photo slot to fill: its shape, and the pixels it needs to print or show sharp. */
export interface PictureSlot {
  format: string;
  /** Width over height. */
  aspect: number;
  /** Pixels across the slot at 200 dpi for print, or the screen pixels. */
  widthPx: number;
}

/** Print needs about this many dots per inch to look sharp at arm's length. */
const PRINT_DPI = 200;

/** The photo slots a design leaves for a photo it does not have yet. */
export function emptySlots(scenes: Record<string, Scene>): PictureSlot[] {
  const slots: PictureSlot[] = [];
  for (const [format, scene] of Object.entries(scenes)) {
    if (!scene.assets.hero || scene.assets.hero.licence !== "placeholder") continue;
    const node = Object.values(scene.nodes).find((n) => n.type === "image" && n.asset === "hero");
    if (!node) continue;
    const { w, h } = slotSize(scene, node);
    const px = scene.canvas.unit === "mm" ? (w / 25.4) * PRINT_DPI : w;
    slots.push({ format, aspect: w / h, widthPx: Math.round(px) });
  }
  return slots;
}

function slotSize(scene: Scene, node: Scene["nodes"][string]): { w: number; h: number } {
  const c = scene.canvas;
  if ("frame" in node && node.frame) return { w: node.frame.w, h: node.frame.h };
  if (!("slot" in node) || !node.slot) return { w: c.w, h: c.h };
  const g = c.grid;
  const colW = (c.w - 2 * g.margin - (g.cols - 1) * g.gutter) / g.cols;
  const rowH = (c.h - 2 * g.margin - (g.rows - 1) * g.gutter) / g.rows;
  const span = (a: number, b: number, track: number) => (b - a + 1) * track + (b - a) * g.gutter;
  let w = span(node.slot.col[0], node.slot.col[1], colW);
  let h = span(node.slot.row[0], node.slot.row[1], rowH);
  // A photo that runs to the page's edges takes the margin on those sides too.
  const bleed = "bleed" in node ? node.bleed : "none";
  if (bleed === "all") return { w: c.w, h: c.h };
  if (bleed === "x") w += 2 * g.margin;
  if (bleed === "y") h += 2 * g.margin;
  return { w, h };
}

/** The shape to ask stock for. */
export function slotAspect(slots: PictureSlot[]): "wide" | "tall" | "square" {
  const mean = slots.reduce((n, s) => n + Math.log(s.aspect), 0) / Math.max(1, slots.length);
  return mean > Math.log(1.2) ? "wide" : mean < Math.log(1 / 1.2) ? "tall" : "square";
}

/** The largest file a library gives a standard key, along the long side. */
const LONG_SIDE: Record<StockSource, number> = { pexels: 2400, pixabay: 1280, openverse: Infinity };
/** Curated libraries look better than open web collections, all else equal. */
const QUALITY: Record<StockSource, number> = { pexels: 1, pixabay: 1, openverse: 0.75 };

const words = (s: string) => new Set(s.toLowerCase().split(/[^a-zऀ-ॿ]+/).filter((w) => w.length > 2).map(stem));
const stem = (w: string) => w.replace(/(ies|es|s)$/, (m) => (m === "ies" ? "y" : "")).replace(/ing$/, "");

/** How well one result fits: what it shows, how little cropping it needs, and whether it is sharp enough. */
export function scorePicture(r: StockResult, subject: string, slots: PictureSlot[]): { score: number; relevance: number; sharp: number } {
  const want = words(subject);
  const has = words([r.title, ...(r.tags ?? [])].join(" "));
  const relevance = want.size ? [...want].filter((w) => has.has(w)).length / want.size : 0;
  const source = r.source ?? "openverse";
  const W = r.width ?? 0;
  const H = r.height ?? 0;
  if (!W || !H) return { score: 0, relevance, sharp: 0 };
  const cap = Math.min(1, LONG_SIDE[source] / Math.max(W, H));
  const [w, h] = [W * cap, H * cap];
  let crop = 0;
  let sharp = 0;
  for (const s of slots) {
    const a = w / h;
    crop += Math.min(a / s.aspect, s.aspect / a);
    // The image's width that falls inside the slot once cropped to its shape.
    const usable = Math.min(w, h * s.aspect);
    sharp += Math.min(1, usable / s.widthPx);
  }
  crop /= slots.length || 1;
  sharp /= slots.length || 1;
  const score = 0.45 * relevance + 0.25 * crop + 0.2 * sharp + 0.1 * QUALITY[source];
  return { score, relevance, sharp };
}

/**
 * People in a picture would pass as the owner's staff or customers, and some subjects never belong on
 * a shop's poster. Judged by the library's own title and tags, so it is a filter, not a guarantee.
 */
const UNFIT = /\b(people|person|persons|man|men|woman|women|girl|boy|child|children|kid|kids|baby|face|faces|portrait|selfie|crowd|model|soldier|military|army|weapon|gun|rifle|police|protest|nude|bikini|blood|injury)\b/i;

export function unfitPicture(r: StockResult): boolean {
  return UNFIT.test([r.title, ...(r.tags ?? [])].join(" , "));
}

/** Results worth using, best first: each shows something asked for and is sharp enough to print or show. */
export function rankPictures(results: StockResult[], subject: string, slots: PictureSlot[]): StockResult[] {
  return results
    .filter((r) => !unfitPicture(r))
    .map((r) => ({ r, ...scorePicture(r, subject, slots) }))
    .filter((x) => x.relevance > 0 && x.sharp >= 0.5)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.r);
}

/** A subject is never one of the owner's own named dishes or products: stock would pass as theirs. */
export function namesOwnItem(subject: string, menu: MenuDocument): boolean {
  const s = ` ${subject.toLowerCase()} `;
  return Object.values(menu.items).some((i) => i.name.trim().length > 2 && s.includes(` ${i.name.toLowerCase().trim()} `));
}

/**
 * Subjects from the content's own words when the brief gave none: moods, places and ingredients. Dish
 * names are left out ("chai" on an Indian menu does not make it a café).
 */
const THEMES: [RegExp, string][] = [
  [/\b(diwali|deepavali|diya)\b/i, "diwali oil lamps"],
  [/\b(holi)\b/i, "holi colours powder"],
  [/\b(christmas|xmas)\b/i, "christmas lights"],
  [/\b(eid|ramadan|iftar)\b/i, "eid lanterns"],
  [/\b(jazz|concert|band|gig|music|live)\b/i, "live music stage lights"],
  [/\b(solar|renewable|wind energy)\b/i, "solar panels"],
  [/\b(exam|results?|students?|school|class|tuition)\b/i, "school books classroom"],
  [/\b(vaccin\w*|clinic|health|doctor|pharmacy|medical)\b/i, "pharmacy clinic shelves"],
  [/\b(salon|hair|spa|beauty|facial)\b/i, "beauty salon interior"],
  [/\b(gym|fitness|yoga)\b/i, "yoga mat studio"],
  [/\b(coffee|cafe|espresso|latte|chai|tea)\b/i, "coffee beans cafe table"],
  [/\b(cake|bakery|pastry|bread|cookies?)\b/i, "bakery flour baking table"],
  [/\b(pizza|pasta|italian)\b/i, "tomatoes basil olive oil"],
  [/\b(sale|discount|offer|% off)\b/i, "shopping bags"],
  [/\b(hours|opening|closed|timings?)\b/i, "shop door open sign"],
];
const BY_KIND: Record<string, string> = {
  menu: "spices wooden table",
  "price-list": "shop counter",
  offer: "shopping bags",
  event: "event lights crowd",
  announcement: "shop front street",
};

export function fallbackSubject(menu: MenuDocument): string {
  const text = [menu.title, menu.subtitle ?? "", ...Object.values(menu.blocks).map((b) => ("text" in b ? (b.text ?? "") : "")), ...Object.values(menu.sections).map((s) => s.name)].join(" ");
  for (const [re, subject] of THEMES) if (re.test(text)) return subject;
  return BY_KIND[menu.kind ?? "menu"] ?? BY_KIND[kindOf(menu).layout === "list" ? "menu" : "announcement"]!;
}

/** The searches tried for a subject: all its words, then fewer, in the slot's shape and then any shape. */
export function searches(subject: string, aspect: "wide" | "tall" | "square"): [string, "wide" | "tall" | "square" | undefined][] {
  const w = subject.trim().split(/\s+/);
  const queries = [...new Set([w.join(" "), w.slice(0, 2).join(" "), w.length > 2 ? w.slice(-2).join(" ") : ""].filter(Boolean))];
  return [...queries.map((q) => [q, aspect] as [string, typeof aspect]), [w.slice(0, 2).join(" "), undefined]];
}

export interface PictureChoice {
  record: AssetRecord;
  subject: string;
  /** The other results worth offering, for the owner to swap to. */
  others: StockResult[];
}

/**
 * Finds and copies in the best stock photo for a design's empty photo slots. Undefined when there are
 * no empty slots or nothing found fits; a failing library is not an error here, the slot stays as it was.
 */
export async function choosePicture(args: { stock: StockLibrary; store: AssetStore; menu: MenuDocument; scenes: Record<string, Scene>; subject?: string }): Promise<PictureChoice | undefined> {
  const slots = emptySlots(args.scenes);
  if (!slots.length) return undefined;
  const asked = args.subject?.trim();
  const subjects = [...new Set([asked && !namesOwnItem(asked, args.menu) ? asked : undefined, fallbackSubject(args.menu)].filter((s): s is string => Boolean(s)))];
  const aspect = slotAspect(slots);
  for (const subject of subjects) {
    // A library with nothing for every word may have it for fewer, or in another shape.
    let ranked: StockResult[] = [];
    for (const [query, shape] of searches(subject, aspect)) {
      ranked = rankPictures(await args.stock.search(query, shape ? { aspect: shape } : {}), subject, slots);
      if (ranked.length) break;
    }
    for (const best of ranked.slice(0, 3)) {
      try {
        const record = await args.stock.import(args.store, best.id);
        return { record, subject, others: ranked.filter((r) => r !== best).slice(0, 11) };
      } catch {
        // A file that will not download: the next best.
      }
    }
  }
  return undefined;
}
