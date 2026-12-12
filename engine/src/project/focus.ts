import { KINDS } from "../kinds";
import type { Block, MenuDocument, Scene } from "../schema";

/**
 * What the owner has selected on the canvas, as the content it shows: a line or figure, a section,
 * the name. A request such as "make this shorter" is about it. Browser-safe: the app uses it to name
 * the selection and offer suggestions, the server to tell the edit task what "this" is.
 */
export type FocusPart =
  | { part: "block"; id: string }
  | { part: "section"; id: string }
  | { part: "name" }
  | { part: "subtitle" }
  | { part: "notes" }
  | { part: "photo" }
  | { part: "qr" };

/** The content parts a node shows, its children's included; empty for a shape or a divider. */
export function focusOf(scene: Scene, menu: MenuDocument, nodeId: string): FocusPart[] {
  const parts: FocusPart[] = [];
  const seen = new Set<string>();
  const add = (p: FocusPart) => {
    const key = "id" in p ? `${p.part}:${p.id}` : p.part;
    if (!seen.has(key)) {
      seen.add(key);
      parts.push(p);
    }
  };
  const visit = (id: string, depth: number) => {
    const node = scene.nodes[id];
    if (!node || depth > 4) return;
    if (node.type === "group") return node.children.forEach((c) => visit(c, depth + 1));
    if (node.type === "image") {
      if (id === "hero") add({ part: "photo" });
      return;
    }
    if (node.type === "qr") return add({ part: "qr" });
    if (!("bind" in node) || typeof node.bind !== "string") return;
    const field = node.bind.replace(/^(content|menu):\//, "");
    const block = field.match(/^blocks\/([\w-]+)/)?.[1];
    const section = field.match(/^sections\/([\w-]+)/)?.[1];
    if (block && menu.blocks[block]) add({ part: "block", id: block });
    else if (section && menu.sections[section]) add({ part: "section", id: section });
    else if (field === "title") add({ part: "name" });
    else if (field === "subtitle") add({ part: "subtitle" });
    else if (field.startsWith("notes")) add({ part: "notes" });
  };
  visit(nodeId, 0);
  return parts;
}

const ROLE_NAMES: Record<string, string> = { headline: "headline", kicker: "line above the headline", body: "line", "fine-print": "fine print" };
const TYPE_NAMES: Record<string, string> = { offer: "offer", when: "date line", place: "place line", cta: "call to action", stat: "figure", chart: "chart", steps: "steps", table: "table" };

/** Whether figures can share a chart: the same unit after the number ("%", "GW", "₹ L"). */
function sameUnit(blocks: Block[]): boolean {
  const unit = (b: Block) => (b.type === "stat" ? b.value.normalize("NFKC").replace(/[\d.,\s]/g, "").toLowerCase() : "?");
  return blocks.every((b) => unit(b) === unit(blocks[0]!));
}

const short = (s: string) => (s.length > 48 ? `${s.slice(0, 47)}…` : s);

/** What a block is called, and its words: 'the headline "New opening hours"'. */
export function blockLabel(b: Block): string {
  const name = b.type === "text" ? ROLE_NAMES[b.role]! : TYPE_NAMES[b.type]!;
  const words = b.type === "stat" ? `${b.value} ${b.text}` : "text" in b ? b.text : undefined;
  return words ? `the ${name} "${short(words)}"` : `the ${name}`;
}

/** The selection in the owner's words: 'the headline "Diwali sale"', "the Starters section". */
export function focusLabel(parts: FocusPart[], menu: MenuDocument): string {
  const one = (p: FocusPart): string => {
    switch (p.part) {
      case "block":
        return blockLabel(menu.blocks[p.id]!);
      case "section": {
        const s = menu.sections[p.id]!;
        return s.untitled ? `the list of ${KINDS[menu.kind].item.many}` : `the ${s.name} section`;
      }
      case "name":
        return `the name "${short(menu.title)}"`;
      case "subtitle":
        return "the line under the name";
      case "notes":
        return "the notes";
      case "photo":
        return "the photo";
      case "qr":
        return "the QR code";
    }
  };
  if (parts.length === 0) return "";
  if (parts.length <= 2) return parts.map(one).join(" and ");
  const blocks = parts.filter((p) => p.part === "block").map((p) => menu.blocks[(p as { id: string }).id]!);
  if (blocks.length === parts.length && blocks.every((b) => b.type === "stat")) return `the ${blocks.length} figures`;
  return `${one(parts[0]!)} and ${parts.length - 1} more`;
}

/**
 * A few changes worth one click for the selection, or for the whole design when nothing is selected.
 * Each is a request in words, sent like one the owner typed, so it goes through the same checks.
 */
export function suggestionsFor(menu: MenuDocument, formats: string[], parts: FocusPart[], options: { search?: boolean } = {}): string[] {
  const poster = KINDS[menu.kind].layout === "poster";
  // Only figures that came from the web can be brought up to date from it: never the owner's own.
  const fromWeb = Boolean(options.search) && menu.blockOrder.some((id) => { const b = menu.blocks[id]; return b?.type === "text" && /^sources?:/i.test(b.text); });
  if (parts.length === 0) {
    const out: string[] = [];
    const headline = menu.blockOrder.find((id) => {
      const b = menu.blocks[id];
      return b?.type === "text" && b.role === "headline";
    });
    if (headline) out.push("Make the headline catchier");
    if (poster && !formats.includes("instagram-story")) out.push("Add an Instagram story");
    if (!poster && Object.keys(menu.items).length > 1) out.push("Sort each section by price, lowest first");
    out.push("Use a darker accent colour");
    if (poster && !menu.blockOrder.some((id) => menu.blocks[id]?.type === "cta")) out.push("Add a line telling people what to do next");
    return out.slice(0, 4);
  }
  const blocks = parts.flatMap((p) => (p.part === "block" && menu.blocks[p.id] ? [menu.blocks[p.id]!] : []));
  // Several figures selected together: the stats as a whole. One chart only when they share a unit.
  if (blocks.length > 1 && blocks.every((b) => b.type === "stat")) {
    return [...(sameUnit(blocks) ? ["Replace these figures with one chart"] : []), "Put the largest figure first", ...(fromWeb ? ["Update these figures with the latest from the web"] : [])];
  }
  const p = parts[0]!;
  if (p.part === "section") {
    const s = menu.sections[p.id]!;
    const many = KINDS[menu.kind].item.many;
    const out = [`Sort these ${many} by price, lowest first`, `Write a short description for each of these ${many}`];
    if (!s.untitled) out.push("Remove this section");
    return out;
  }
  if (p.part === "name") return menu.subtitle ? ["Remove the line under the name"] : [];
  if (p.part === "subtitle") return ["Make it shorter", "Remove it"];
  if (p.part === "notes") return ["Make the notes shorter", "Remove the notes"];
  if (p.part !== "block") return [];
  const b = menu.blocks[p.id]!;
  const stats = menu.blockOrder.map((id) => menu.blocks[id]!).filter((x) => x.type === "stat");
  switch (b.type) {
    case "text":
      if (b.role === "headline") return ["Make it shorter", "Make it catchier", "Translate it into Hindi"];
      if (b.role === "fine-print") return /^sources?:/i.test(b.text) ? [] : ["Make it shorter", "Remove it"];
      return ["Make it shorter", "Make it fine print", "Move it to the end", "Remove it"];
    case "offer":
      return ["Make it shorter", "Make it catchier"];
    case "cta":
      return ["Make it more urgent", "Make it shorter"];
    case "when":
    case "place":
      return ["Move it above the headline", "Remove it"];
    case "stat":
      return [...(poster && stats.length > 1 && sameUnit(stats) ? ["Replace all the figures with one chart"] : []), "Remove it"];
    case "chart":
      return ["Sort the bars, largest first", ...(b.rows.length <= 6 ? ["Replace it with separate figures"] : []), ...(fromWeb ? ["Bring it up to date from the web"] : []), "Remove it"];
    case "steps":
      return ["Make the steps shorter", "Remove it"];
    case "table":
      return ["Make it shorter", "Remove it"];
  }
  return [];
}
