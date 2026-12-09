import type { FormatId } from "../compose/formats";
import type { ContentKind, ContentDocument } from "../schema";

/**
 * What changes from one kind of design to another. The pipeline is the same for all of them: the
 * kind picks the compositions (list or poster), the words the app and the prompts use, and defaults.
 */
export interface KindSpec {
  id: ContentKind;
  name: string;
  /** list: carried by sections of items with prices; poster: carried by blocks, with items optional. */
  layout: "list" | "poster";
  item: { one: string; many: string };
  /** Formats when the owner names none. */
  defaultFormats: FormatId[];
  /** The title when the owner gives no name. */
  defaultTitle: string;
  /** Under the QR code, when the QR is not a call to action of its own. */
  qrLabel: string;
  /** For the brief parser: what this kind is and what to look for. */
  summary: string;
  /**
   * How far the fitter may grow the page's type above the format's base size. A list fills its
   * page with larger type; a poster's body stays small beside its headline, which sizes itself.
   */
  typeGrow: number;
}

export const KINDS: Record<ContentKind, KindSpec> = {
  menu: {
    id: "menu",
    name: "Menu",
    layout: "list",
    typeGrow: 1.8,
    item: { one: "dish", many: "dishes" },
    defaultFormats: ["a4-menu"],
    defaultTitle: "Our menu",
    qrLabel: "Full menu online",
    summary: "A restaurant, café or food menu: dishes with prices, in sections.",
  },
  "price-list": {
    id: "price-list",
    name: "Price list",
    layout: "list",
    typeGrow: 1.8,
    item: { one: "item", many: "items" },
    defaultFormats: ["a4-menu"],
    defaultTitle: "Price list",
    qrLabel: "Full price list online",
    summary: "Services or products with prices, in sections: a salon, spa, gym, clinic, tuition centre, laundry or shop.",
  },
  offer: {
    id: "offer",
    name: "Offer poster",
    layout: "poster",
    typeGrow: 1.5,
    item: { one: "product", many: "products" },
    defaultFormats: ["instagram-post"],
    defaultTitle: "Special offer",
    qrLabel: "Details online",
    summary: "A sale, discount or deal: a headline, the offer, dates and terms, perhaps a few products with prices.",
  },
  event: {
    id: "event",
    name: "Event poster",
    layout: "poster",
    typeGrow: 1.5,
    item: { one: "item", many: "items" },
    defaultFormats: ["instagram-post"],
    defaultTitle: "Event",
    qrLabel: "Details online",
    summary: "An event, workshop, gig, class or meetup: a name, date and time, place, and how to join.",
  },
  announcement: {
    id: "announcement",
    name: "Announcement",
    layout: "poster",
    typeGrow: 1.5,
    item: { one: "item", many: "items" },
    defaultFormats: ["instagram-post"],
    defaultTitle: "Announcement",
    qrLabel: "More online",
    summary: "News or a notice to share: an opening, new arrivals, changed hours, a closure, a hiring call, or how to do something (steps, deadlines, a timetable).",
  },
  stats: {
    id: "stats",
    name: "Stat poster",
    layout: "poster",
    typeGrow: 1.5,
    item: { one: "item", many: "items" },
    defaultFormats: ["instagram-post"],
    defaultTitle: "In numbers",
    qrLabel: "More online",
    summary: "Key figures to show off: results, a year in numbers, impact. Two to six numbers, each counting a different thing.",
  },
  chart: {
    id: "chart",
    name: "Chart",
    layout: "poster",
    typeGrow: 1.5,
    item: { one: "item", many: "items" },
    defaultFormats: ["instagram-post"],
    defaultTitle: "Chart",
    qrLabel: "Data online",
    summary: "One measure compared across months, places or options: sales by month, members over the year, votes, survey results. Labels with numbers, drawn as bars.",
  },
};

export const kindOf = (doc: Pick<ContentDocument, "kind">): KindSpec => KINDS[doc.kind ?? "menu"];

const FORMAT_WORDS: Record<FormatId, { list: string; poster: string }> = {
  "a4-menu": { list: "A4", poster: "A4 poster" },
  "a5-card": { list: "A5 card", poster: "A5 flyer" },
  "table-tent": { list: "Table tent", poster: "Table tent" },
  "instagram-post": { list: "Instagram post", poster: "Instagram post" },
  "instagram-story": { list: "Instagram story", poster: "Instagram story" },
};

/** What the owner calls a format for this kind: "A4 menu", "A4 price list", "A4 poster", "A5 flyer". */
export function formatLabel(kind: ContentKind, format: FormatId): string {
  const spec = KINDS[kind];
  const words = FORMAT_WORDS[format];
  if (spec.layout === "poster") return words.poster;
  return format === "a4-menu" ? `A4 ${spec.name.toLowerCase()}` : words.list;
}
