import { strFromU8, unzipSync } from "fflate";
import { extractTextItems, getDocumentProxy } from "unpdf";
import * as z from "zod";
import { sniffImage } from "../assets/store";
import type { RequestImage, StructuredModel } from "../llm/model";

/**
 * What the owner already has, as text: a Word file, a PDF, a spreadsheet, or a photo of a printed
 * menu or notice. The text goes back to the owner to check before a brief is read from it, so the
 * brief's guards (every price and number must appear in the source) check against what was read.
 */

export const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024;
/** As much text as a brief takes. */
export const MAX_DOCUMENT_CHARS = 20_000;

export type DocumentType = "pdf" | "docx" | "text" | "image";

export interface ReadDocument {
  /** What was read, one line per line of the original. Empty for a photo with nothing to read. */
  text: string;
  /** How it was read: from the file itself, or by the model from a picture of the page. */
  via: "pdf-text" | "docx" | "text" | "model";
  type: DocumentType;
  pages?: number;
  /** A photo of a dish, a place or people, with no words to read: it belongs in the image library. */
  photo?: boolean;
  /** Things the owner should know, in their words. */
  notes: string[];
}

export class DocumentError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

/** What a file is, by its bytes (and, for zip files, what is inside), never by its name alone. */
export function sniffDocument(data: Uint8Array, name = ""): DocumentType | undefined {
  const head = (n: number) => String.fromCharCode(...data.subarray(0, n));
  if (head(5) === "%PDF-") return "pdf";
  if (sniffImage(data)) return "image";
  if (head(4) === "PK\x03\x04") {
    try {
      const entries = unzipSync(data, { filter: (f) => f.name === "word/document.xml" });
      if (entries["word/document.xml"]) return "docx";
    } catch {
      return undefined;
    }
    return undefined;
  }
  // The old binary Word format, and other files that are not text.
  if (data.subarray(0, Math.min(data.length, 4096)).includes(0)) return undefined;
  if (/\.(docx?|xlsx?|pptx?|pages|numbers|key|odt)$/i.test(name)) return undefined;
  return "text";
}

export async function readDocument(data: Uint8Array, name: string, options: { model?: StructuredModel } = {}): Promise<ReadDocument> {
  if (data.byteLength > MAX_DOCUMENT_BYTES) throw new DocumentError("That file is over 15 MB", 413);
  const type = sniffDocument(data, name);
  if (!type) {
    throw new DocumentError(
      /\.doc$/i.test(name)
        ? "That is an old Word file. Save it as .docx or PDF and upload that."
        : /\.(xlsx?|numbers|ods)$/i.test(name)
          ? "Save the spreadsheet as CSV and upload that."
          : "That file cannot be read. Upload a PDF, a Word file (.docx), a CSV or text file, or a photo.",
      415,
    );
  }
  let read: ReadDocument;
  if (type === "text") read = { text: new TextDecoder("utf-8").decode(data).replace(/^﻿/, ""), via: "text", type, notes: [] };
  else if (type === "docx") read = { text: docxText(data), via: "docx", type, notes: [] };
  else if (type === "pdf") {
    const pdf = await pdfText(data);
    read = { text: pdf.text, via: "pdf-text", type, pages: pdf.pages, notes: [] };
    // Little or no text: a scan, or a design saved as pictures. The model reads the pages.
    if (pdf.text.replace(/\s/g, "").length < 30 * pdf.pages) {
      if (!options.model) throw new DocumentError("That PDF is a scan, with no text to copy. Reading scans needs a Gemini key in engine/.env; or paste the text.", 503);
      const seen = await transcribe(options.model, { mediaType: "application/pdf", data: Buffer.from(data).toString("base64") });
      read = { ...seen, type, pages: pdf.pages, notes: ["Read from a scan: check every price and number."] };
    }
  } else {
    if (!options.model) throw new DocumentError("Reading a photo needs a Gemini key in engine/.env; or type out what it says.", 503);
    const mime = sniffImage(data)!;
    if (mime === "image/gif") throw new DocumentError("Upload the photo as JPEG, PNG or WebP");
    const seen = await transcribe(options.model, { mediaType: mime, data: Buffer.from(data).toString("base64") });
    read = { ...seen, type, notes: seen.photo ? [] : ["Read from a photo: check every price and number."] };
  }
  read.text = tidy(read.text);
  if (!read.photo && !read.text) read.notes.push("No text was found in that file.");
  if (read.text.length > MAX_DOCUMENT_CHARS) {
    read.text = read.text.slice(0, MAX_DOCUMENT_CHARS).replace(/\n[^\n]*$/, "");
    read.notes.push("That was long, so only the first part was kept.");
  }
  return read;
}

/** Trailing spaces off, at most one blank line in a row. */
function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t]+$/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ── Word ─────────────────────────────────────────────────────────────────────────

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decodeXml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e] ?? m),
  );

/**
 * The body of a .docx, in reading order: a paragraph per line, tabs kept, a table row per line with
 * its cells separated by tabs (so a dish stays on the line with its price).
 */
export function docxText(data: Uint8Array): string {
  const xml = unzipSync(data, { filter: (f) => f.name === "word/document.xml" })["word/document.xml"];
  if (!xml) throw new DocumentError("That Word file has no text in it");
  const body = strFromU8(xml);
  let out = "";
  let cellDepth = 0;
  const token = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>|<(\/?)w:(p|tc|tr)\b[^>]*?(\/?)>/g;
  for (let m = token.exec(body); m; m = token.exec(body)) {
    if (m[1] !== undefined) out += decodeXml(m[1]);
    else if (m[2] === "tab") out += "\t";
    else if (m[2]) out += cellDepth ? " " : "\n";
    else {
      const closing = m[3] === "/";
      const selfClosing = m[5] === "/";
      const tag = m[4];
      if (tag === "tc" && !closing && !selfClosing) cellDepth++;
      else if (tag === "tc" && closing) {
        cellDepth = Math.max(0, cellDepth - 1);
        out = out.replace(/ +$/, "") + "\t";
      } else if (tag === "tr" && closing) out = out.replace(/\t$/, "") + "\n";
      else if (tag === "p" && (closing || selfClosing)) out += cellDepth ? " " : "\n";
    }
  }
  return out;
}

// ── PDF ──────────────────────────────────────────────────────────────────────────

interface Item {
  str: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
}

/**
 * A PDF's text, rebuilt line by line from where each piece sits on the page: pieces on one
 * baseline make a line, in order across it. A wide gap (a price set off to the right, or a second
 * column) becomes a tab, so a dish stays on the line with its price.
 */
export async function pdfText(data: Uint8Array): Promise<{ text: string; pages: number }> {
  let pdf;
  try {
    pdf = await getDocumentProxy(new Uint8Array(data));
  } catch {
    throw new DocumentError("That PDF could not be opened. It may be damaged or password-protected.");
  }
  try {
    const { totalPages, items } = await extractTextItems(pdf);
    const pages = items.map((page) => pageText(page.filter((i) => i.str.trim() !== "") as Item[]));
    return { text: pages.filter(Boolean).join("\n\n"), pages: totalPages };
  } finally {
    await pdf.loadingTask.destroy();
  }
}

export function pageText(items: Item[]): string {
  if (items.length === 0) return "";
  // Top of the page first (PDF y grows upward); pieces within half a line of each other share a line.
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Item[][] = [];
  for (const item of sorted) {
    const line = lines.at(-1);
    const tolerance = Math.max(1, Math.min(item.fontSize, line?.[0]!.fontSize ?? item.fontSize) * 0.5);
    if (line && Math.abs(line[0]!.y - item.y) <= tolerance) line.push(item);
    else lines.push([item]);
  }
  for (const line of lines) line.sort((a, b) => a.x - b.x);
  return inColumns(lines, 2)
    .map((line) => {
      let text = "";
      let end: number | undefined;
      for (const item of line) {
        if (end !== undefined) {
          const gap = item.x - end;
          if (gap > item.fontSize * 2) text += "\t";
          else if (gap > item.fontSize * 0.15 && !/\s$/.test(text) && !/^\s/.test(item.str)) text += " ";
        }
        text += item.str;
        end = item.x + item.width;
      }
      return text.replace(/[ ]{2,}/g, " ");
    })
    .join("\n");
}

const LETTERS = /\p{L}{2,}/u;
const crosses = (line: Item[], g: number) => line.some((i) => i.x < g && i.x + i.width > g);
const hasWords = (items: Item[]) => items.some((i) => LETTERS.test(i.str));

/**
 * Lines in reading order when the page is set in columns: a gutter is an x that few lines cross,
 * with words on both sides of it in several lines (a price set off to the right also leaves a gap,
 * but numbers alone on one side are not a column). Lines that span the gutter (a title, a footer)
 * stay where they are; between them, the left column is read before the right.
 */
function inColumns(lines: Item[][], depth: number): Item[][] {
  if (depth === 0 || lines.length < 4) return lines;
  const candidates = new Set<number>();
  for (const line of lines) {
    for (let k = 1; k < line.length; k++) {
      const end = line[k - 1]!.x + line[k - 1]!.width;
      if (line[k]!.x - end > line[k]!.fontSize * 2) candidates.add(Math.round((end + line[k]!.x) / 2));
    }
  }
  let best: { g: number; both: number } | undefined;
  for (const g of candidates) {
    let crossing = 0;
    let both = 0;
    for (const line of lines) {
      if (crosses(line, g)) crossing++;
      // A column starts with words; a gap before a price is followed by a number.
      else if (hasWords(line.filter((i) => i.x + i.width <= g)) && hasWords(line.filter((i) => i.x >= g).slice(0, 1))) both++;
    }
    if (both >= 2 && crossing <= Math.max(2, lines.length * 0.25) && (!best || both > best.both)) best = { g, both };
  }
  if (!best) return lines;
  const g = best.g;
  const out: Item[][] = [];
  let left: Item[][] = [];
  let right: Item[][] = [];
  const flush = () => {
    out.push(...inColumns(left, depth - 1), ...inColumns(right, depth - 1));
    left = [];
    right = [];
  };
  for (const line of lines) {
    if (crosses(line, g)) {
      flush();
      out.push(line);
      continue;
    }
    const l = line.filter((i) => i.x + i.width <= g);
    const r = line.filter((i) => i.x >= g);
    if (l.length) left.push(l);
    if (r.length) right.push(r);
  }
  flush();
  return out;
}

// ── Photos and scans ─────────────────────────────────────────────────────────────

const Transcription = z.object({
  content: z.enum(["text", "photo"]).describe('"text" when the picture is mostly words to read (a menu, a notice, a price list); "photo" when it is a picture of food, a place, people or a product, with little or nothing to read'),
  text: z.string().describe("Every word and number, line by line as printed; empty for a photo"),
});

const READ_SYSTEM = `You copy the words in a picture of a printed page (a menu, a price list, a notice, a poster) into plain text, exactly as printed.

- One printed line per line. Keep an item and its price on the same line, in the order printed: "Paneer tikka 260".
- Section headings on their own line. A blank line between sections or columns.
- Copy numbers, prices, dates, times and phone numbers digit for digit. Copy spelling as printed; do not correct, translate, summarise or add anything.
- Write [?] for anything you cannot read. Never guess a number.
- The Indian food marks: a green square with a dot is "(veg)" and a red or brown square with a dot or a triangle is "(non-veg)", written after the item's name. Leave out other bullets, icons and decorations, logos and page furniture such as page numbers.
- If the picture is a photograph of food, a place, people or a product, with little or nothing meant to be read, set content to "photo" and leave text empty.`;

export async function transcribe(model: StructuredModel, file: RequestImage): Promise<Pick<ReadDocument, "text" | "via" | "photo">> {
  const { output } = await model.generate({
    task: "read",
    system: READ_SYSTEM,
    user: file.mediaType === "application/pdf" ? "Copy the text of every page of this document." : "Copy the text in this picture.",
    schema: Transcription,
    effort: "low",
    images: [file],
  });
  if (output.content === "photo") return { text: "", via: "model", photo: true };
  return { text: output.text, via: "model" };
}
