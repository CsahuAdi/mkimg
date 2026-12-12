import { kindOf } from "../kinds";
import type { MenuDocument, Scene } from "../schema";
import type { StockLibrary, StockResult, StockSource } from "./stock";
import { sniffImage, type AssetRecord, type AssetStore } from "./store";
import { checkScenePrompt, wrapScenePrompt, type ImageGenerator } from "./generate";
import { isFatalModelError, type RequestImage, type StructuredModel } from "../llm/model";
import { reviewPictures, type PictureContext, type PictureVerdict } from "../quality/pictures";

/** Why the model turned pictures down, in the owner's words: "5 showed people, 1 was too dark". */
export function turnedDown(verdicts: PictureVerdict[]): string {
  const WORDS: Record<string, string> = { people: "showed people", "text-or-logo": "had words or a logo", watermark: "had a watermark", "owner-product": "looked like your own product", "off-topic": "did not fit", "poor-quality": "were poor quality", "dark-or-dull": "were too dark", unsettling: "were unsuitable", distorted: "were distorted" };
  const counts = new Map<string, number>();
  for (const v of verdicts.filter((x) => !x.usable)) {
    const why = v.problems[0] ?? "off-topic";
    counts.set(why, (counts.get(why) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${(WORDS[k] ?? k).replace(/^were /, n === 1 ? "was " : "were ")}`).join(", ");
}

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
  return heroSlots(scenes, true);
}

/** Every photo slot, filled or not: the shape a replacement picture should have. */
export function photoSlots(scenes: Record<string, Scene>): PictureSlot[] {
  return heroSlots(scenes, false);
}

function heroSlots(scenes: Record<string, Scene>, emptyOnly: boolean): PictureSlot[] {
  const slots: PictureSlot[] = [];
  for (const [format, scene] of Object.entries(scenes)) {
    if (!scene.assets.hero || (emptyOnly && scene.assets.hero.licence !== "placeholder")) continue;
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
    // Sharp enough for the checker's 150 dpi floor in print (this scores against 200).
    .filter((x) => x.relevance > 0 && x.sharp >= 0.75)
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
  [/\b(jazz|concert|band|gig|music|live)\b/i, "microphone stage spotlight"],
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
  event: "event string lights",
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
  /** True when the model looked at it before it went in. */
  reviewed: boolean;
}

/** What the model is told about the design when it judges pictures for it. */
export function pictureContext(menu: MenuDocument, subject: string): PictureContext {
  const headline = Object.values(menu.blocks).find((b) => b.type === "text" && b.role === "headline");
  return {
    kind: `${/^[aeiou]/i.test(kindOf(menu).name) ? "an" : "a"} ${kindOf(menu).name.toLowerCase()}`,
    name: menu.title,
    ...(headline && "text" in headline ? { headline: headline.text } : {}),
    subject,
    products: Object.values(menu.items).slice(0, 12).map((i) => i.name),
  };
}

/** Thumbnails to show the model; a picture whose thumbnail will not load is left out. */
async function thumbnails(results: StockResult[], get: typeof fetch): Promise<{ r: StockResult; image: RequestImage }[]> {
  const loaded = await Promise.all(
    results.map(async (r) => {
      try {
        const res = await get(r.thumbnail, { signal: AbortSignal.timeout(15_000) });
        if (!res.ok) return undefined;
        const data = new Uint8Array(await res.arrayBuffer());
        const mime = sniffImage(data);
        if (!mime || mime === "image/gif") return undefined;
        return { r, image: { mediaType: mime, data: Buffer.from(data).toString("base64") } as RequestImage };
      } catch {
        return undefined;
      }
    }),
  );
  return loaded.filter((x): x is { r: StockResult; image: RequestImage } => Boolean(x));
}

/** How many ranked results the model looks at for each subject. */
const REVIEWED = 6;

/**
 * Finds and copies in the best stock photo for a design's empty photo slots. With a model, it looks at
 * the best-ranked results first and only one it passes goes in. Undefined when there are no empty slots
 * or nothing fits; a failing library is not an error here, the slot stays as it was.
 */
export async function choosePicture(args: { stock: StockLibrary; store: AssetStore; menu: MenuDocument; scenes: Record<string, Scene>; subject?: string; model?: StructuredModel; fetch?: typeof fetch; onReview?: (subject: string, verdicts: PictureVerdict[]) => void }): Promise<PictureChoice | undefined> {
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
    let order = ranked.slice(0, 3);
    if (args.model && ranked.length) {
      const shown = await thumbnails(ranked.slice(0, REVIEWED), args.fetch ?? fetch);
      const verdicts = await reviewPictures(args.model, shown.map((x) => x.image), pictureContext(args.menu, subject));
      args.onReview?.(subject, verdicts);
      order = verdicts.filter((v) => v.usable).sort((a, b) => b.fit - a.fit || a.n - b.n).map((v) => shown[v.n - 1]!.r);
    }
    for (const best of order) {
      try {
        const record = await args.stock.import(args.store, best.id);
        return { record, subject, others: ranked.filter((r) => r !== best).slice(0, 11), reviewed: Boolean(args.model) };
      } catch {
        // A file that will not download: the next best.
      }
    }
  }
  return undefined;
}

export interface GeneratedPicture {
  record?: AssetRecord;
  subject: string;
  /** Why nothing was used: the subject was refused, or every attempt failed the model's look. */
  refused?: string;
  attempts: { shows: string; problems: string[] }[];
  /** A picture drawn earlier for the same subject, colours and shape, used again instead of drawing. */
  reused?: boolean;
}

export interface DrawnPictures {
  records: AssetRecord[];
  subject: string;
  refused?: string;
  /** Every picture the model looked at and turned down, and why. */
  attempts: { shows: string; problems: string[] }[];
  reused?: boolean;
}

const AVOID: Record<string, string> = {
  people: "any person, face or hand",
  "text-or-logo": "any writing, sign or logo",
  watermark: "any watermark",
  "owner-product": "plated food or finished products",
  "off-topic": "anything other than the subject",
  "poor-quality": "blur and clutter",
  "dark-or-dull": "dark, muddy light",
  unsettling: "anything unpleasant",
  distorted: "warped or melted shapes",
};

interface DrawArgs {
  generator: ImageGenerator;
  store: AssetStore;
  menu: MenuDocument;
  scenes: Record<string, Scene>;
  subject?: string;
  palette: { paper: string; ink: string; accent: string };
  model?: StructuredModel;
  /** Rounds of drawing: a round draws what is still missing, avoiding what the last one got wrong. */
  tries?: number;
  /** How many passed pictures are wanted: versions for the owner to choose between. */
  count?: number;
  /** Use pictures drawn before for the same subject, colours and shape instead of drawing new ones. */
  reuse?: boolean;
  /** The photo's shape; by default the empty photo slots', else every photo slot's. */
  aspect?: "wide" | "tall" | "square";
  /** The wait before looking again when the model fails. */
  retryMs?: number;
}

/**
 * Draws pictures for the design's photo under principle 1: a scene or objects that set the mood, never
 * the owner's products, people or words. With a model, it looks at every picture (all of a round in one
 * look), and what failed is drawn again with its problems named; nothing it did not pass is stored.
 */
export async function drawPictures(args: DrawArgs): Promise<DrawnPictures> {
  const products = Object.values(args.menu.items).map((i) => i.name);
  const asked = args.subject?.trim();
  const subject = asked && !checkScenePrompt(asked, products) ? asked : fallbackSubject(args.menu);
  const refused = checkScenePrompt(subject, products);
  if (refused) return { records: [], subject, refused, attempts: [] };
  const empty = emptySlots(args.scenes);
  const slots = empty.length ? empty : photoSlots(args.scenes);
  const shape = args.aspect ?? slotAspect(slots.length ? slots : [{ format: "", aspect: 1, widthPx: 1080 }]);
  const aspect = shape === "wide" ? "16:9" : shape === "tall" ? "3:4" : "1:1";
  const count = Math.max(1, args.count ?? 1);
  const drawnFor = [subject.toLowerCase().replace(/\s+/g, " "), args.palette.accent.toLowerCase(), shape].join("|");
  if (args.reuse) {
    const before = (await args.store.list()).filter((r) => r.source === "generated" && r.drawnFor === drawnFor).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (before.length) return { records: before.slice(0, count), subject, attempts: [], reused: true };
  }
  const records: AssetRecord[] = [];
  const attempts: DrawnPictures["attempts"] = [];
  const avoid: string[] = [];
  for (let round = 0; round < (args.tries ?? 2) && records.length < count; round++) {
    const prompt = wrapScenePrompt(subject, args.palette, avoid);
    const settled = await Promise.allSettled(Array.from({ length: count - records.length }, () => args.generator.generate(prompt, aspect)));
    const images = settled.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    // Out of allowance or down: what was drawn is kept; with nothing drawn, the reason goes to the caller.
    if (!images.length) {
      if (records.length) break;
      throw (settled.find((r) => r.status === "rejected") as PromiseRejectedResult).reason;
    }
    let usable = images.map(() => true);
    if (args.model) {
      const shown = images.map(({ data, mime }) => ({ mediaType: (sniffImage(data) ?? mime) as RequestImage["mediaType"], data: Buffer.from(data).toString("base64") }));
      // The pictures are already paid for: a busy or failing model gets a second chance before they are lost.
      const verdicts = await reviewPictures(args.model, shown, pictureContext(args.menu, subject)).catch(async (err) => {
        if (isFatalModelError(err)) throw err;
        await new Promise((r) => setTimeout(r, args.retryMs ?? 3000));
        return reviewPictures(args.model!, shown, pictureContext(args.menu, subject));
      });
      usable = verdicts.map((v) => v.usable);
      for (const v of verdicts) {
        if (v.usable) continue;
        attempts.push({ shows: v.shows, problems: v.problems });
        for (const p of v.problems) if (AVOID[p] && !avoid.includes(AVOID[p]!)) avoid.push(AVOID[p]!);
      }
    }
    for (const [i, { data }] of images.entries()) {
      if (usable[i]) records.push(await args.store.put(data, { source: "generated", licence: "generated", title: subject.slice(0, 200), drawnFor }));
    }
    if (settled.some((r) => r.status === "rejected")) break;
  }
  return { records, subject, attempts };
}

/** One picture for a new design's photo: one drawn before for the same subject if there is one. */
export async function generatePicture(args: Omit<DrawArgs, "count">): Promise<GeneratedPicture> {
  const drawn = await drawPictures({ ...args, count: 1 });
  return { subject: drawn.subject, attempts: drawn.attempts, ...(drawn.records[0] ? { record: drawn.records[0] } : {}), ...(drawn.refused ? { refused: drawn.refused } : {}), ...(drawn.reused ? { reused: true } : {}) };
}

/** Of the owner's own pictures, the one that fills the photo slots with the least cropping. */
export async function ownPicture(store: AssetStore, ids: string[], scenes: Record<string, Scene>): Promise<AssetRecord | undefined> {
  const records = (await Promise.all(ids.map((id) => store.get(id).catch(() => undefined)))).filter((r): r is AssetRecord => Boolean(r));
  const slots = emptySlots(scenes);
  const crop = (r: AssetRecord) => slots.reduce((n, s) => n + Math.min(r.width / r.height / s.aspect, s.aspect / (r.width / r.height)), 0);
  return records.sort((a, b) => crop(b) - crop(a))[0];
}
