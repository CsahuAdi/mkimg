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
  /** For the owner, on the start screen: what this kind is for, in a few words. */
  tagline: string;
  /** What the owner might paste, shown in the empty text box. */
  example: string;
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
    defaultFormats: ["a4", "table-tent", "instagram-post"],
    defaultTitle: "Our menu",
    qrLabel: "Full menu online",
    summary: "A restaurant, café or food menu: dishes with prices, in sections.",
    tagline: "Dishes and prices, for the table, the wall or a screen",
    example: "Spice Route Kitchen\n\nSTARTERS\nSamosa chaat 180\nPaneer tikka 260\n\nMAINS\nButter chicken 420\nDal makhani 280",
  },
  "price-list": {
    id: "price-list",
    name: "Price list",
    layout: "list",
    typeGrow: 1.8,
    item: { one: "item", many: "items" },
    defaultFormats: ["a4", "instagram-post"],
    defaultTitle: "Price list",
    qrLabel: "Full price list online",
    summary: "Services or products with prices, in sections: a salon, spa, gym, clinic, tuition centre, laundry or shop.",
    tagline: "Services or products with prices: a salon, gym, clinic or class",
    example: "Glow Studio rate card\n\nHAIR\nHaircut 400\nHair spa 900 / 1400 (short / long)\n\nSKIN\nClean-up 700\nFacial 1200",
  },
  offer: {
    id: "offer",
    name: "Offer poster",
    layout: "poster",
    typeGrow: 1.5,
    item: { one: "product", many: "products" },
    defaultFormats: ["instagram-post", "portrait-post", "a4"],
    defaultTitle: "Special offer",
    qrLabel: "Details online",
    summary: "A sale, discount or deal: a headline, the offer, dates and terms, perhaps a few products with prices.",
    tagline: "A sale, a discount or a deal",
    example: "Diwali sale at Kala Kurti House\nFlat 30% off, 1 to 5 November\nVisit us on MG Road\nNot valid on new arrivals",
  },
  event: {
    id: "event",
    name: "Event poster",
    layout: "poster",
    typeGrow: 1.5,
    item: { one: "item", many: "items" },
    defaultFormats: ["instagram-post", "instagram-story", "a4"],
    defaultTitle: "Event",
    qrLabel: "Details online",
    summary: "An event, workshop, gig, class or meetup: a name, date and time, place, and how to join.",
    tagline: "A workshop, gig, class or meetup",
    example: "Open mic night at The Attic\nFriday 6 Feb, 8 pm\nFree entry, sign up at the bar",
  },
  announcement: {
    id: "announcement",
    name: "Announcement",
    layout: "poster",
    typeGrow: 1.5,
    item: { one: "item", many: "items" },
    defaultFormats: ["a4", "instagram-post"],
    defaultTitle: "Announcement",
    qrLabel: "More online",
    summary: "News or a notice to share: an opening, new arrivals, changed hours, a closure, a hiring call, or how to do something (steps, deadlines, a timetable).",
    tagline: "News, a notice, new hours, a hiring call or how-to steps",
    example: "Green Leaf Pharmacy\nHoliday hours for Pongal\n14 and 15 January: 9 am to 1 pm\n16 January: closed",
  },
  stats: {
    id: "stats",
    name: "Stat poster",
    layout: "poster",
    typeGrow: 1.5,
    item: { one: "item", many: "items" },
    defaultFormats: ["portrait-post", "slide", "a4"],
    defaultTitle: "In numbers",
    qrLabel: "More online",
    summary: "Key figures to show off: results, a year in numbers, impact. Two to six numbers, each counting a different thing.",
    tagline: "Key numbers: results, impact, a year in review",
    example: "Annapurna Food Trust: 2025 in numbers\n1,84,000 meals served\n62 schools reached\n1,250 volunteers",
  },
  chart: {
    id: "chart",
    name: "Chart",
    layout: "poster",
    typeGrow: 1.5,
    item: { one: "item", many: "items" },
    defaultFormats: ["slide", "portrait-post", "a4"],
    defaultTitle: "Chart",
    qrLabel: "Data online",
    summary: "One measure compared across months, places or options: sales by month, members over the year, votes, survey results. Labels with numbers, drawn as bars.",
    tagline: "Numbers to compare, drawn as bars from your data",
    example: "Members each month at FitZone Gym\nJan 210\nMar 265\nJun 340\nSep 410\nDec 525",
  },
};

export const kindOf = (doc: Pick<ContentDocument, "kind">): KindSpec => KINDS[doc.kind ?? "menu"];

const FORMAT_WORDS: Record<FormatId, { list: string; poster: string }> = {
  a4: { list: "A4", poster: "A4 poster" },
  a5: { list: "A5 card", poster: "A5 flyer" },
  "table-tent": { list: "Table tent", poster: "Table tent" },
  "instagram-post": { list: "Square post", poster: "Square post" },
  "portrait-post": { list: "Portrait post", poster: "Portrait post" },
  "instagram-story": { list: "Story", poster: "Story" },
  slide: { list: "Slide", poster: "Slide" },
};

/** What the owner calls a format for this kind: "A4 menu", "A4 price list", "A4 poster", "A5 flyer". */
export function formatLabel(kind: ContentKind, format: FormatId): string {
  const spec = KINDS[kind];
  const words = FORMAT_WORDS[format];
  if (spec.layout === "poster") return words.poster;
  return format === "a4" ? `A4 ${spec.name.toLowerCase()}` : words.list;
}
