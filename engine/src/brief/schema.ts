import * as z from "zod";
import { FORMAT_IDS, type FormatId } from "../compose/formats";
import { CONTENT_KINDS, type MenuDocument } from "../schema";

export const STYLE_IDS = ["editorial-warm", "street-bold", "clean-modern"] as const;
export type StyleId = (typeof STYLE_IDS)[number];

/**
 * What the brief parser asks the model for. Lists, not ID-keyed records: structured outputs
 * cannot express records, and code assigns IDs, so the model never invents one.
 */
export const BLOCK_TYPES = ["headline", "kicker", "offer", "when", "place", "body", "cta", "fine-print", "stat", "chart", "steps", "table"] as const;
export const FIGURE_TYPES = ["stat", "chart", "steps", "table"] as const;

export const BriefDraft = z.object({
  kind: z.enum(CONTENT_KINDS).describe("What the owner is making"),
  businessName: z.string().nullable().describe("The business's name as the input writes it; null if the input does not give one"),
  tagline: z.string().nullable().describe("A short line from the input to show with the name, such as 'Dinner menu'; null if none"),
  currency: z.string().describe("ISO 4217 code: INR unless the input shows another currency"),
  sections: z.array(
    z.object({
      name: z.string(),
      items: z.array(
        z.object({
          name: z.string(),
          prices: z.array(z.object({ label: z.string().nullable(), amount: z.number() })).describe("Empty when the input gives no price"),
          diet: z.enum(["veg", "non-veg", "egg"]).nullable(),
          description: z.string().nullable(),
          addons: z.array(z.object({ name: z.string(), amount: z.number() })),
          available: z.boolean(),
        }),
      ),
    }),
  ),
  notes: z.array(z.string()).describe("Lines from the input that apply to the whole list: taxes, allergens, timings"),
  blocks: z
    .array(
      z.object({
        type: z.enum(BLOCK_TYPES),
        text: z.string(),
        url: z.string().nullable().describe("cta only: a URL the input gives for it"),
        date: z.string().nullable().describe("when only: the first date as YYYY-MM-DD, if the input gives day and month"),
        value: z.string().nullable().default(null).describe("stat only: the figure exactly as the input writes it"),
        rows: z
          .array(z.object({ label: z.string(), value: z.number(), shown: z.string().nullable() }))
          .default([])
          .describe("chart only: one bar per row; empty otherwise"),
        items: z.array(z.string()).default([]).describe("steps only: the steps in order, without their numbers; empty otherwise"),
        head: z.array(z.string()).default([]).describe("table only: the column headings; empty otherwise"),
        cells: z.array(z.object({ cells: z.array(z.string()) })).default([]).describe("table only: each row, one cell per heading; empty otherwise"),
      }),
    )
    .describe("Posters only, in reading order; empty for menu and price-list"),
  formats: z.array(z.enum(FORMAT_IDS)).describe("Formats the owner asked for; empty if none named"),
  tone: z.array(z.string()).describe("Words from the request about the look or feel"),
  style: z.enum(STYLE_IDS).nullable(),
  accentColor: z.string().nullable().describe("A brand colour the owner gave, as #RRGGBB; null if none"),
  menuUrl: z.string().nullable().describe("A URL for the full list online, only if the input gives one"),
  picture: z
    .string()
    .nullable()
    .default(null)
    .describe("A stock photo search, 2 to 5 words, for the design's photo: a scene, place, season, objects or ingredients that set the mood; never one of the owner's named dishes or products"),
  writeDescriptions: z.boolean().describe("True only if the owner explicitly asked for dish descriptions to be written"),
  research: z
    .array(z.string())
    .default([])
    .describe("Up to three web searches for public facts the owner asked to show but did not give; empty when the input has what the design needs"),
  questions: z.array(z.object({ topic: z.enum(["prices", "dishes", "details", "format", "other"]), question: z.string() })),
  assumptions: z.array(z.string()).describe("Defaults chosen instead of asking, in plain words for the owner"),
});
export type BriefDraft = z.infer<typeof BriefDraft>;

/** The checked brief the rest of the pipeline works from. */
export interface Brief {
  menu: MenuDocument;
  formats: FormatId[];
  style: StyleId;
  /** True when the style came from the owner's words; false when it is a default. */
  styleFromOwner: boolean;
  accentColor?: string;
  menuUrl?: string;
  /** What the design's photo should show, as a stock search: a scene or mood, never the owner's own dish or product. */
  picture?: string;
  tone: string[];
  questions: BriefDraft["questions"];
  assumptions: string[];
  /** Web pages the brief's facts came from, when the owner asked for facts they did not give, with the passages used. */
  sources?: { title: string; url: string; content?: string }[];
  /** What the owner sent, which later changes are checked against. */
  input?: string;
  /** Changes the owner asked for in words while checking the brief. */
  requests?: string[];
}

/** The section name the brief uses for dishes with no heading in the input. */
export const UNTITLED = "Menu";
