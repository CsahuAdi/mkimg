import { KINDS } from "../kinds";
import { UNTITLED, type BriefDraft } from "./schema";

/**
 * Code checks that the brief says only what the owner gave (principle 8): every name, price,
 * note and description must come from the input. The parser sends failures back to the model.
 */
export interface Source {
  text: string;
  tokens: Set<string>;
  numbers: Set<number>;
}

export function source(text: string): Source {
  return { text, tokens: new Set(tokens(text)), numbers: numbersIn(text) };
}

/** Words in any script, lower-cased; punctuation and symbols ignored. */
export function tokens(text: string): string[] {
  return text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Decimal digits in any script (६०, ٦٠, ৬০) as ASCII. Unicode keeps each script's digits in runs of ten, zero first. */
export function asciiDigits(text: string): string {
  return text.replace(/\p{Nd}/gu, (d) => {
    const cp = d.codePointAt(0)!;
    let start = cp;
    while (/\p{Nd}/u.test(String.fromCodePoint(start - 1))) start--;
    return String((cp - start) % 10);
  });
}

/**
 * Bars are drawn from bare numbers, so every bar must be in one unit: "98.6%" beside "412", or
 * "₹1.2L" beside "₹80K", would draw a misleading chart. Returns the two that clash, if any.
 */
export function mixedUnits(rows: { value: number; shown?: string | null }[]): string | undefined {
  const unit = (r: { value: number; shown?: string | null }) => (r.shown ?? "").normalize("NFKC").replace(/[\d.,\s]/g, "").toLowerCase();
  const first = rows[0];
  const other = rows.find((r) => unit(r) !== unit(first!));
  return first && other ? `"${first.shown ?? first.value}" and "${other.shown ?? other.value}"` : undefined;
}

export function numbersIn(text: string): Set<number> {
  const found = new Set<number>();
  for (const m of asciiDigits(text.normalize("NFKC")).matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
    const n = Number(m[0].replace(/,/g, ""));
    if (Number.isFinite(n)) found.add(n);
  }
  return found;
}

function missingWords(value: string, src: Source): string[] {
  return tokens(value).filter((t) => !src.tokens.has(t));
}

const DIET_MARK = /(?:\bnon[\s-]?veg\b|\bveg(?:etarian|an)?\b|\bnv\b|\beggless\b|\bjain\b|\(v\)|\(nv\)|\(e\)|🟢|🔴|🟤|🟩|🟥|🟫)/iu;
const DESCRIPTION_ASK = /\bdescri(?:be|ption|ptions)\b/i;

/**
 * A figure's numbers come from the input, and a bar's printed figure is the number its length is
 * drawn from, so the chart cannot show one figure and draw another.
 */
function figureErrors(block: BriefDraft["blocks"][number], src: Source, words: (what: string, value: string | null) => void): string[] {
  const errors: string[] = [];
  const t = block.type;
  if (t !== "stat" && block.value) errors.push(`Only a stat takes a value; the ${t} line "${block.text}" has one`);
  if (t !== "chart" && block.rows.length) errors.push(`Only a chart takes rows; the ${t} line "${block.text}" has some`);
  if (t !== "steps" && block.items.length) errors.push(`Only steps take items; the ${t} line "${block.text}" has some`);
  if (t !== "table" && (block.head.length || block.cells.length)) errors.push(`Only a table takes head and cells; the ${t} line "${block.text}" has them`);
  if (t === "stat") {
    if (!block.value?.trim()) errors.push(`The stat "${block.text}" has no value; give the figure as the input writes it`);
    else words(`The figure for "${block.text}"`, block.value);
    if (!block.text.trim()) errors.push(`The stat "${block.value}" needs text: what it counts, as the input writes it`);
  }
  if (t === "chart") {
    if (block.rows.length < 2) errors.push(`The chart "${block.text}" needs at least two rows; one figure is a stat`);
    for (const row of block.rows) {
      words(`The chart label`, row.label);
      if (!src.numbers.has(row.value)) errors.push(`Chart value ${row.value} for "${row.label}" is not in the input; use only figures the input gives`);
      if (numbersIn(row.label).has(row.value)) errors.push(`The chart label "${row.label}" is its figure; label each bar with what it measures (a year, a place, a kind)`);
      if (row.value < 0) errors.push(`Chart value ${row.value} for "${row.label}" is negative; bars start from zero`);
      if (row.shown) {
        words(`The chart figure for "${row.label}"`, row.shown);
        if (!numbersIn(row.shown).has(row.value)) errors.push(`"${row.label}" shows "${row.shown}" but its bar is drawn from ${row.value}; value must be the number in shown`);
      }
    }
    const mixed = mixedUnits(block.rows);
    if (mixed) errors.push(`The chart "${block.text}" mixes ${mixed}: its bars must measure one thing in one unit; keep figures that do not compare as separate stats`);
  }
  if (t === "steps") {
    if (block.items.length < 2) errors.push(`Steps need at least two items; "${block.text}" has ${block.items.length}`);
    block.items.forEach((item, i) => words(`Step ${i + 1}`, item));
  }
  if (t === "table") {
    if (!block.head.length) errors.push(`The table "${block.text}" needs column headings`);
    block.head.forEach((h) => words("The table heading", h));
    block.cells.forEach((row, i) => {
      if (row.cells.length !== block.head.length) errors.push(`Table row ${i + 1} has ${row.cells.length} cells; the table has ${block.head.length} columns`);
      row.cells.forEach((c) => words(`A cell in table row ${i + 1}`, c));
    });
    if (!block.cells.length) errors.push(`The table "${block.text}" has no rows`);
  }
  return errors;
}

export function checkDraft(draft: BriefDraft, src: Source): string[] {
  const errors: string[] = [];
  const words = (what: string, value: string | null) => {
    if (!value) return;
    const missing = missingWords(value, src);
    if (missing.length) errors.push(`${what} "${value}" uses words that are not in the input (${missing.join(", ")}); copy it as written`);
  };

  words("Business name", draft.businessName);
  words("Tagline", draft.tagline);
  for (const note of draft.notes) words("Note", note);
  if (draft.menuUrl && !src.text.includes(draft.menuUrl)) errors.push(`URL "${draft.menuUrl}" is not in the input`);

  // Poster lines: the owner's words, and numbers (percentages, dates, times) from the input.
  const poster = KINDS[draft.kind].layout === "poster";
  if (!poster && draft.blocks.length) errors.push(`A ${draft.kind} has no blocks; put its lines in tagline or notes, and leave blocks empty`);
  for (const block of draft.blocks) {
    words(`The ${block.type} line`, block.text);
    errors.push(...figureErrors(block, src, words));
    if (block.url && !src.text.includes(block.url)) errors.push(`URL "${block.url}" is not in the input`);
    if (block.url && block.type !== "cta") errors.push(`Only a cta line takes a URL; the ${block.type} line "${block.text}" has one`);
    if (block.date && block.type !== "when") errors.push(`Only a when line takes a date; the ${block.type} line "${block.text}" has one`);
  }
  // One headline; an offer may carry the poster alone, under the business name.
  const headlines = draft.blocks.filter((b) => b.type === "headline").length;
  const offers = draft.blocks.filter((b) => b.type === "offer").length;
  if (poster && headlines > 1) errors.push(`A poster has at most one headline line; this one has ${headlines}`);
  const figures = draft.blocks.filter((b) => b.type === "stat" || b.type === "chart" || b.type === "steps" || b.type === "table").length;
  if (poster && draft.blocks.length && headlines === 0 && offers === 0 && figures === 0) errors.push("A poster needs a headline line, or an offer line that carries it");
  if (draft.kind === "stats" && !draft.blocks.some((b) => b.type === "stat")) errors.push("A stats poster needs stat blocks, one per key figure; or choose another kind");
  if (draft.kind === "chart" && !draft.blocks.some((b) => b.type === "chart")) errors.push("A chart poster needs a chart block; or choose another kind");
  if (draft.writeDescriptions && !DESCRIPTION_ASK.test(src.text)) {
    errors.push("writeDescriptions is true but the owner did not ask for descriptions; set it to false and keep only descriptions the input has");
  }

  // Diet marks must come from the input, not from what a dish name suggests.
  const dishNames = draft.sections.flatMap((s) => s.items.map((d) => d.name));
  let withoutNames = src.text;
  for (const name of dishNames) withoutNames = withoutNames.split(name).join(" ");
  const marksInInput = DIET_MARK.test(withoutNames);

  for (const section of draft.sections) {
    if (section.name !== UNTITLED) words("Section", section.name);
    for (const dish of section.items) {
      words("Item", dish.name);
      for (const price of dish.prices) {
        if (!src.numbers.has(price.amount)) errors.push(`Price ${price.amount} for "${dish.name}" is not in the input; use only prices the input gives`);
        if (price.amount < 0) errors.push(`Price ${price.amount} for "${dish.name}" is negative`);
        words(`Price label for "${dish.name}"`, price.label);
      }
      for (const addon of dish.addons) {
        words(`Add-on for "${dish.name}"`, addon.name);
        if (!src.numbers.has(addon.amount)) errors.push(`Add-on price ${addon.amount} for "${dish.name}" is not in the input`);
      }
      if (dish.description && !draft.writeDescriptions) words(`Description for "${dish.name}"`, dish.description);
      if (dish.diet && !marksInInput) {
        errors.push(`"${dish.name}" has diet "${dish.diet}" but the input marks no diets; set diet to null unless the input marks it`);
      }
    }
  }
  if (draft.questions.length > 2) errors.push(`Ask at most two questions; there are ${draft.questions.length}`);
  return errors;
}
