import * as z from "zod";
import { ICON_NAMES } from "../assets/icon-names";
import { HistoryEntry, Id } from "./common";

export const Price = z.object({
  /** Variant name such as "Half", "Full" or "Large". Omitted for a single price. */
  label: z.string().min(1).optional(),
  amount: z.number().nonnegative(),
});
export type Price = z.infer<typeof Price>;

export const Diet = z.enum(["veg", "non-veg", "egg"]);
export type Diet = z.infer<typeof Diet>;

export const AddOn = z.object({
  name: z.string().min(1),
  amount: z.number().nonnegative(),
});

export const Item = z.object({
  name: z.string().min(1),
  /** Empty when the source had no price: the item is kept and flagged, never given an invented price. */
  prices: z.array(Price),
  diet: Diet.optional(),
  available: z.boolean().default(true),
  tags: z.array(z.string().min(1)).default([]),
  addons: z.array(AddOn).default([]),
  /** Only present when the user wrote one or explicitly asked the AI for one. */
  desc: z.string().min(1).optional(),
});
export type Item = z.infer<typeof Item>;

/** An icon the owner chose for a line, figure or section ("none" turns off the one chosen by rule). */
export const IconChoice = z.enum([...ICON_NAMES, "none"]);

export const Section = z.object({
  name: z.string().min(1),
  /** Shown beside the heading; lists carry none unless the owner chooses one. */
  icon: IconChoice.optional(),
  order: z.array(Id),
  /** The source gave these dishes no heading: the name is for the editor only and is not printed. */
  untitled: z.boolean().optional(),
});
export type Section = z.infer<typeof Section>;

/**
 * What a project is: the kind decides the words the app uses, the compositions that apply and
 * what the brief parser looks for. List kinds are carried by sections and items; poster kinds by blocks.
 */
export const CONTENT_KINDS = ["menu", "price-list", "offer", "event", "announcement", "stats", "chart"] as const;
export const ContentKind = z.enum(CONTENT_KINDS);
export type ContentKind = z.infer<typeof ContentKind>;

/** A piece of non-list content, always in the owner's own words. */
export const Block = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("text"),
    /** headline: the main line; kicker: a short line above it; body: supporting lines; fine-print: terms and conditions. */
    role: z.enum(["headline", "kicker", "body", "fine-print"]),
    text: z.string().min(1),
    icon: IconChoice.optional(),
  }),
  /** The offer as the owner wrote it ("20% off", "Buy 1 get 1"), shown with emphasis. */
  z.object({ type: z.literal("offer"), text: z.string().min(1) }),
  /** A date, time or range as the owner wrote it. `date` is a machine-readable copy for checks; it is never printed. */
  z.object({ type: z.literal("when"), text: z.string().min(1), date: z.iso.date().optional(), icon: IconChoice.optional() }),
  z.object({ type: z.literal("place"), text: z.string().min(1), icon: IconChoice.optional() }),
  /** A call to action; its URL, if any, becomes the QR code. */
  z.object({ type: z.literal("cta"), text: z.string().min(1), url: z.url().optional(), icon: IconChoice.optional() }),
  /** A key figure: the number as the owner wrote it ("2.4 lakh", "98%"), and what it counts (`text`). */
  z.object({ type: z.literal("stat"), value: z.string().min(1).max(16), text: z.string().min(1), icon: IconChoice.optional() }),
  /**
   * A bar chart, drawn from the data and never from a picture of one. `text` is its title; each row's
   * `value` sets the bar's length from zero, and `shown`, if the owner wrote the figure another way
   * ("₹1.2L", "45%"), is what prints at the bar's tip.
   */
  z.object({
    type: z.literal("chart"),
    text: z.string().min(1).optional(),
    rows: z
      .array(z.object({ label: z.string().min(1), value: z.number().nonnegative(), shown: z.string().min(1).max(16).optional() }))
      .min(2)
      .max(12),
  }),
  /** Numbered steps, in order; `text` is the title above them. The numbers are drawn, not written. */
  z.object({ type: z.literal("steps"), text: z.string().min(1).optional(), items: z.array(z.string().min(1)).min(2).max(10) }),
  /** A small table such as a timetable or a comparison; `text` is its title. Every row has one cell per heading. */
  z.object({
    type: z.literal("table"),
    text: z.string().min(1).optional(),
    head: z.array(z.string().min(1)).min(1).max(6),
    rows: z.array(z.array(z.string())).min(1).max(20),
  }),
]);
export type Block = z.infer<typeof Block>;

/** One per project. Every format's scene reads its content from here. */
export const MenuDocument = z
  .object({
    version: z.literal(1),
    id: Id,
    kind: ContentKind.default("menu"),
    /** The business or organiser: a restaurant, salon, shop or event host. */
    title: z.string().min(1),
    /** No business was named: the title is the kind's placeholder, for the editor only, and a poster does not print it. */
    titleUnset: z.boolean().optional(),
    subtitle: z.string().min(1).optional(),
    /** ISO 4217 code, used for the currency symbol. */
    currency: z.string().length(3).default("INR"),
    sectionOrder: z.array(Id),
    sections: z.record(Id, Section),
    items: z.record(Id, Item),
    /** Menu-wide lines such as GST, service charge and allergen notes. */
    notes: z.array(z.string().min(1)).default([]),
    blocks: z.record(Id, Block).default({}),
    blockOrder: z.array(Id).default([]),
    history: z.array(HistoryEntry).default([]),
  })
  .superRefine((menu, ctx) => {
    for (const blockId of menu.blockOrder) {
      if (!menu.blocks[blockId]) ctx.addIssue({ code: "custom", path: ["blockOrder"], message: `Unknown block "${blockId}"` });
    }
    for (const [blockId, block] of Object.entries(menu.blocks)) {
      if (!menu.blockOrder.includes(blockId)) ctx.addIssue({ code: "custom", path: ["blocks", blockId], message: `Block "${blockId}" is missing from blockOrder` });
      if (block.type === "table") {
        block.rows.forEach((row, i) => {
          if (row.length !== block.head.length) ctx.addIssue({ code: "custom", path: ["blocks", blockId, "rows", i], message: `Row ${i + 1} has ${row.length} cells; the table has ${block.head.length} columns` });
        });
      }
    }
    const seen = new Map<string, string>();
    for (const sectionId of menu.sectionOrder) {
      if (!menu.sections[sectionId]) {
        ctx.addIssue({ code: "custom", path: ["sectionOrder"], message: `Unknown section "${sectionId}"` });
      }
    }
    for (const [sectionId, section] of Object.entries(menu.sections)) {
      if (!menu.sectionOrder.includes(sectionId)) {
        ctx.addIssue({ code: "custom", path: ["sections", sectionId], message: `Section "${sectionId}" is missing from sectionOrder` });
      }
      for (const itemId of section.order) {
        if (!menu.items[itemId]) {
          ctx.addIssue({ code: "custom", path: ["sections", sectionId, "order"], message: `Unknown item "${itemId}"` });
        }
        const other = seen.get(itemId);
        if (other) {
          ctx.addIssue({ code: "custom", path: ["sections", sectionId, "order"], message: `Item "${itemId}" is in both "${other}" and "${sectionId}"` });
        }
        seen.set(itemId, sectionId);
      }
    }
    for (const itemId of Object.keys(menu.items)) {
      if (!seen.has(itemId)) {
        ctx.addIssue({ code: "custom", path: ["items", itemId], message: `Item "${itemId}" is not in any section` });
      }
    }
  });
export type MenuDocument = z.infer<typeof MenuDocument>;
export type MenuDocumentInput = z.input<typeof MenuDocument>;

/** The general name: a menu is one kind of content document. */
export const ContentDocument = MenuDocument;
export type ContentDocument = MenuDocument;

/** Every string a block prints, in reading order: its title or line, then its figures, steps or cells. */
export function blockStrings(block: Block): string[] {
  switch (block.type) {
    case "stat":
      return [block.value, block.text];
    case "chart":
      return [...(block.text ? [block.text] : []), ...block.rows.flatMap((r) => [r.label, r.shown ?? String(r.value)])];
    case "steps":
      return [...(block.text ? [block.text] : []), ...block.items];
    case "table":
      return [...(block.text ? [block.text] : []), ...block.head, ...block.rows.flat().filter(Boolean)];
    default:
      return [block.text];
  }
}
