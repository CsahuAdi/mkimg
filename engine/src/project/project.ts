import * as z from "zod";
import { slug } from "../brief/parser";
import { EditRejected } from "../patch/apply";
import { KINDS } from "../kinds";
import { Block, ContentKind, Diet, IconChoice, Id, MenuDocument, PatchOp, Price, Scene } from "../schema";

/** What the checker found on one format, as the editor shows it: flagged, never silently fixed. */
export const ProjectIssue = z.object({
  kind: z.string().min(1),
  nodeId: z.string().optional(),
  itemId: z.string().optional(),
  detail: z.string(),
});
export type ProjectIssue = z.infer<typeof ProjectIssue>;

/** A web page a fact came from: its passages are a source like the owner's own words. */
export const SourcePage = z.object({ title: z.string(), url: z.string(), content: z.string().default("") });
export type SourcePage = z.infer<typeof SourcePage>;

/**
 * Where the content came from, so a change asked for later can be checked against it: the owner's
 * text, the pages found by search, and every change they asked for in their own words.
 */
export const ProjectSource = z.object({
  text: z.string().default(""),
  pages: z.array(SourcePage).default([]),
  requests: z.array(z.string()).default([]),
});
export type ProjectSource = z.infer<typeof ProjectSource>;

/**
 * One restaurant's work: the menu entered once, and a scene per format that reads from it.
 * Content edits go to the menu and reach every format; layout edits go to one scene.
 */
export const Project = z
  .object({
    version: z.literal(1),
    id: Id,
    name: z.string().min(1),
    /** The project's style; every scene uses it. */
    style: z.string().min(1),
    /** Format ids in the order the workspace shows their tabs. */
    formats: z.array(z.string().min(1)).min(1),
    menu: MenuDocument,
    scenes: z.record(z.string(), Scene),
    /** The checker's findings per format, from the last fit. */
    issues: z.record(z.string(), z.array(ProjectIssue)).default({}),
    /** Issues the owner dismissed, by issueKey. */
    dismissed: z.array(z.string()).default([]),
    source: ProjectSource.default({ text: "", pages: [], requests: [] }),
    /** What the design's photo shows, as a stock search: where swapping it starts. */
    picture: z.string().max(100).optional(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .superRefine((p, ctx) => {
    for (const format of p.formats) {
      const scene = p.scenes[format];
      if (!scene) ctx.addIssue({ code: "custom", path: ["scenes"], message: `No scene for format "${format}"` });
      else if (scene.menu !== p.menu.id) ctx.addIssue({ code: "custom", path: ["scenes", format], message: `Scene reads menu "${scene.menu}", not "${p.menu.id}"` });
    }
  });
export type Project = z.infer<typeof Project>;

export const issueKey = (format: string, issue: ProjectIssue) => [format, issue.kind, issue.nodeId ?? "", issue.itemId ?? ""].join(":");

/** Edits to the menu content, which every format shows. */
export const ContentAction = z.discriminatedUnion("type", [
  z.object({ type: z.literal("set-price"), item: Id, variant: z.int().min(0).default(0), amount: z.number().nonnegative() }),
  z.object({ type: z.literal("set-name"), item: Id, name: z.string().trim().min(1) }),
  z.object({ type: z.literal("set-available"), item: Id, available: z.boolean() }),
  /** A new item at the end of a section: one price, or all of them; a description and diet mark if given. */
  z.object({
    type: z.literal("add-dish"),
    section: Id,
    name: z.string().trim().min(1),
    amount: z.number().nonnegative().optional(),
    prices: z.array(Price).max(6).optional(),
    desc: z.string().trim().min(1).optional(),
    diet: Diet.optional(),
  }),
  z.object({ type: z.literal("remove-dish"), item: Id }),
  /** All of an item's prices at once: one, or labelled variants such as half and full. */
  z.object({ type: z.literal("set-prices"), item: Id, prices: z.array(Price).max(6) }),
  /** An item's description; null removes it. */
  z.object({ type: z.literal("set-desc"), item: Id, desc: z.string().trim().min(1).nullable() }),
  /** An item's diet mark; null removes it. */
  z.object({ type: z.literal("set-diet"), item: Id, diet: Diet.nullable() }),
  z.object({ type: z.literal("set-title"), title: z.string().trim().min(1) }),
  /** A poster line: the headline, the offer, a date. Its role stays; only the words change. */
  z.object({ type: z.literal("set-block-text"), block: Id, text: z.string().trim().min(1) }),
  /** A call to action's link, which its QR codes follow; null removes the link and the QR codes. */
  z.object({ type: z.literal("set-block-url"), block: Id, url: z.url().nullable() }),
  /** The small icon before a line or figure label: a name, "none" to hide it, null to let the rules choose. */
  z.object({ type: z.literal("set-block-icon"), block: Id, icon: IconChoice.nullable() }),
  /** The icon beside a section heading: a name, or null (or "none") for no icon. */
  z.object({ type: z.literal("set-section-icon"), section: Id, icon: IconChoice.nullable() }),
  /**
   * A whole block: a stat's number, a chart's rows, the steps, a table's cells. It may change type
   * too (stats into a chart, a body line into fine print), which lays the design out again.
   */
  z.object({ type: z.literal("set-block"), block: Id, value: Block }),
  /** A new line or figure, after the given one (null: first; left out: last). */
  z.object({ type: z.literal("add-block"), block: Block, after: Id.nullable().optional() }),
  z.object({ type: z.literal("remove-block"), block: Id }),
  /** A line or figure to a new place in the reading order, counted from 0. */
  z.object({ type: z.literal("move-block"), block: Id, to: z.int().min(0) }),
  /** What the project is: an offer poster becomes an event poster, a chart, a menu. */
  z.object({ type: z.literal("set-kind"), kind: ContentKind }),
  /** The short line under the name; null removes it. */
  z.object({ type: z.literal("set-subtitle"), subtitle: z.string().trim().min(1).nullable() }),
  /** Lines for the whole list: taxes, allergens, timings. Empty removes them. */
  z.object({ type: z.literal("set-notes"), notes: z.array(z.string().trim().min(1)).max(8) }),
  z.object({ type: z.literal("add-section"), name: z.string().trim().min(1), after: Id.nullable().optional() }),
  z.object({ type: z.literal("rename-section"), section: Id, name: z.string().trim().min(1) }),
  /** A section and every item in it. */
  z.object({ type: z.literal("remove-section"), section: Id }),
  z.object({ type: z.literal("move-section"), section: Id, to: z.int().min(0) }),
  /** An item to another section (or another place in its own), at the given place or last. */
  z.object({ type: z.literal("move-item"), item: Id, section: Id, to: z.int().min(0).optional() }),
]);
export type ContentAction = z.infer<typeof ContentAction>;

/** The blocks that can carry an icon. */
const ICON_HOLDERS = new Set(["text", "when", "place", "cta", "stat"]);

/** The patch for one content action, checked against the menu it applies to. */
export function contentOps(menu: MenuDocument, action: ContentAction): PatchOp[] {
  const item = "item" in action ? menu.items[action.item] : undefined;
  if ("item" in action && !item) throw new EditRejected(`No dish "${action.item}"`);
  switch (action.type) {
    case "set-price": {
      const prices = item!.prices;
      if (action.variant < prices.length) return [{ op: "replace", path: `/items/${action.item}/prices/${action.variant}/amount`, value: action.amount }];
      // A dish flagged "no price found" gets its first price.
      if (action.variant === 0 && prices.length === 0) return [{ op: "add", path: `/items/${action.item}/prices/0`, value: { amount: action.amount } }];
      throw new EditRejected(`"${item!.name}" has no price ${action.variant + 1}`);
    }
    case "set-name":
      return [{ op: "replace", path: `/items/${action.item}/name`, value: action.name }];
    case "set-available":
      return [{ op: "replace", path: `/items/${action.item}/available`, value: action.available }];
    case "set-prices":
      return [{ op: "replace", path: `/items/${action.item}/prices`, value: action.prices }];
    case "set-desc":
      if (action.desc === null) return item!.desc ? [{ op: "remove", path: `/items/${action.item}/desc` }] : [];
      return [{ op: item!.desc ? "replace" : "add", path: `/items/${action.item}/desc`, value: action.desc }];
    case "set-diet":
      if (action.diet === null) return item!.diet ? [{ op: "remove", path: `/items/${action.item}/diet` }] : [];
      return [{ op: item!.diet ? "replace" : "add", path: `/items/${action.item}/diet`, value: action.diet }];
    case "set-title":
      return [{ op: "replace", path: "/title", value: action.title }, ...(menu.titleUnset ? [{ op: "remove" as const, path: "/titleUnset" }] : [])];
    case "set-block-icon": {
      const block = menu.blocks[action.block];
      if (!block) throw new EditRejected(`No line "${action.block}"`);
      if (!ICON_HOLDERS.has(block.type)) throw new EditRejected(`A ${block.type} has no icon; lines, dates, places, calls to action and figures do`);
      const had = (block as { icon?: string }).icon !== undefined;
      if (action.icon === null) return had ? [{ op: "remove", path: `/blocks/${action.block}/icon` }] : [];
      return [{ op: had ? "replace" : "add", path: `/blocks/${action.block}/icon`, value: action.icon }];
    }
    case "set-section-icon": {
      const section = menu.sections[action.section];
      if (!section) throw new EditRejected(`No section "${action.section}"`);
      const icon = action.icon === "none" ? null : action.icon;
      if (icon === null) return section.icon ? [{ op: "remove", path: `/sections/${action.section}/icon` }] : [];
      return [{ op: section.icon ? "replace" : "add", path: `/sections/${action.section}/icon`, value: icon }];
    }
    case "set-block-text":
      if (!menu.blocks[action.block]) throw new EditRejected(`No line "${action.block}"`);
      return [{ op: "replace", path: `/blocks/${action.block}/text`, value: action.text }];
    case "set-block-url": {
      const block = menu.blocks[action.block];
      if (!block) throw new EditRejected(`No line "${action.block}"`);
      if (block.type !== "cta") throw new EditRejected("Only a call to action has a link");
      if (action.url === null) return block.url ? [{ op: "remove", path: `/blocks/${action.block}/url` }] : [];
      return [{ op: block.url ? "replace" : "add", path: `/blocks/${action.block}/url`, value: action.url }];
    }
    case "set-block": {
      const block = menu.blocks[action.block];
      if (!block) throw new EditRejected(`No line "${action.block}"`);
      checkBlock(action.value);
      return [{ op: "replace", path: `/blocks/${action.block}`, value: action.value }];
    }
    case "add-block": {
      checkBlock(action.block);
      if (action.after && !menu.blocks[action.after]) throw new EditRejected(`No line "${action.after}"`);
      if (kindOf(menu).layout === "list") throw new EditRejected(`A ${kindOf(menu).name.toLowerCase()} prints sections of items, not poster lines; make it a poster first`);
      const id = freeId(blockRoot(action.block), menu.blocks);
      const at = action.after === undefined ? menu.blockOrder.length : action.after === null ? 0 : menu.blockOrder.indexOf(action.after) + 1;
      return [
        { op: "add", path: `/blocks/${id}`, value: action.block },
        { op: "add", path: `/blockOrder/${at}`, value: id },
      ];
    }
    case "remove-block": {
      if (!menu.blocks[action.block]) throw new EditRejected(`No line "${action.block}"`);
      return [
        { op: "remove", path: `/blockOrder/${menu.blockOrder.indexOf(action.block)}` },
        { op: "remove", path: `/blocks/${action.block}` },
      ];
    }
    case "move-block": {
      const from = menu.blockOrder.indexOf(action.block);
      if (from < 0) throw new EditRejected(`No line "${action.block}"`);
      const to = Math.min(action.to, menu.blockOrder.length - 1);
      return from === to ? [] : [{ op: "move", from: `/blockOrder/${from}`, path: `/blockOrder/${to}` }];
    }
    case "set-kind":
      return kindOps(menu, action.kind);
    case "set-subtitle":
      if (action.subtitle === null) return menu.subtitle ? [{ op: "remove", path: "/subtitle" }] : [];
      return [{ op: menu.subtitle ? "replace" : "add", path: "/subtitle", value: action.subtitle }];
    case "set-notes":
      return [{ op: "replace", path: "/notes", value: action.notes }];
    case "add-section": {
      if (action.after && !menu.sections[action.after]) throw new EditRejected(`No section "${action.after}"`);
      if (kindOf(menu).layout === "poster" && menu.sectionOrder.length >= 3) throw new EditRejected("A poster shows a short list: three sections at most");
      const id = freeId(slug(action.name) || "section", { ...menu.sections, ...menu.items });
      const at = action.after === undefined ? menu.sectionOrder.length : action.after === null ? 0 : menu.sectionOrder.indexOf(action.after) + 1;
      return [
        { op: "add", path: `/sections/${id}`, value: { name: action.name, order: [] } },
        { op: "add", path: `/sectionOrder/${at}`, value: id },
      ];
    }
    case "rename-section": {
      const section = menu.sections[action.section];
      if (!section) throw new EditRejected(`No section "${action.section}"`);
      // A heading the owner names is printed, even where the source gave none.
      return [{ op: "replace", path: `/sections/${action.section}/name`, value: action.name }, ...(section.untitled ? [{ op: "remove" as const, path: `/sections/${action.section}/untitled` }] : [])];
    }
    case "remove-section": {
      const section = menu.sections[action.section];
      if (!section) throw new EditRejected(`No section "${action.section}"`);
      if (kindOf(menu).layout === "list" && menu.sectionOrder.length === 1) throw new EditRejected(`A ${kindOf(menu).name.toLowerCase()} needs at least one section`);
      return [
        ...section.order.map((id) => ({ op: "remove" as const, path: `/items/${id}` })),
        { op: "remove", path: `/sectionOrder/${menu.sectionOrder.indexOf(action.section)}` },
        { op: "remove", path: `/sections/${action.section}` },
      ];
    }
    case "move-section": {
      const from = menu.sectionOrder.indexOf(action.section);
      if (from < 0) throw new EditRejected(`No section "${action.section}"`);
      const to = Math.min(action.to, menu.sectionOrder.length - 1);
      return from === to ? [] : [{ op: "move", from: `/sectionOrder/${from}`, path: `/sectionOrder/${to}` }];
    }
    case "move-item": {
      const target = menu.sections[action.section];
      if (!target) throw new EditRejected(`No section "${action.section}"`);
      const [fromId, from] = Object.entries(menu.sections).find(([, s]) => s.order.includes(action.item))!;
      const fromAt = from.order.indexOf(action.item);
      const size = fromId === action.section ? target.order.length - 1 : target.order.length;
      const to = Math.min(action.to ?? size, size);
      if (fromId === action.section && fromAt === to) return [];
      return [
        { op: "remove", path: `/sections/${fromId}/order/${fromAt}` },
        { op: "add", path: `/sections/${action.section}/order/${to}`, value: action.item },
      ];
    }
    case "add-dish": {
      const section = menu.sections[action.section];
      if (!section) throw new EditRejected(`No section "${action.section}"`);
      const root = slug(action.name) || "dish";
      let id = root;
      for (let n = 2; menu.items[id]; n++) id = `${root}-${n}`;
      const prices = action.prices ?? (action.amount === undefined ? [] : [{ amount: action.amount }]);
      const value = { name: action.name, prices, available: true, tags: [], addons: [], ...(action.desc ? { desc: action.desc } : {}), ...(action.diet ? { diet: action.diet } : {}) };
      return [
        { op: "add", path: `/items/${id}`, value },
        { op: "add", path: `/sections/${action.section}/order/-`, value: id },
      ];
    }
    case "remove-dish": {
      const [sectionId, section] = Object.entries(menu.sections).find(([, s]) => s.order.includes(action.item))!;
      return [
        { op: "remove", path: `/sections/${sectionId}/order/${section.order.indexOf(action.item)}` },
        { op: "remove", path: `/items/${action.item}` },
      ];
    }
  }
}

/** A block the schema allows but the editor cannot use. */
function checkBlock(block: Block): void {
  if (block.type === "table" && block.rows.some((r) => r.length !== block.head.length)) throw new EditRejected("Every row needs one cell per column");
}

const kindOf = (menu: MenuDocument) => KINDS[menu.kind];

/** A block's id says what it is: "headline", "chart", "chart-2". */
const blockRoot = (block: Block) => (block.type === "text" ? block.role : block.type);

function freeId(root: string, taken: Record<string, unknown>): string {
  let id = root;
  for (let n = 2; taken[id]; n++) id = `${root}-${n}`;
  return id;
}

/**
 * A new kind keeps the content and changes what it is called and how it is laid out. A poster's
 * lines cannot become a menu (a list prints only sections), and a placeholder name follows the kind.
 */
function kindOps(menu: MenuDocument, kind: ContentKind): PatchOp[] {
  if (kind === menu.kind) return [];
  const from = KINDS[menu.kind];
  const to = KINDS[kind];
  if (to.layout === "list") {
    if (menu.blockOrder.length) throw new EditRejected(`A ${to.name.toLowerCase()} prints sections of items; remove the poster's lines and figures first, or keep it a poster`);
    if (Object.keys(menu.items).length === 0) throw new EditRejected(`A ${to.name.toLowerCase()} needs items to list; add some first`);
  }
  const ops: PatchOp[] = [{ op: "replace", path: "/kind", value: kind }];
  const placeholder = menu.titleUnset || menu.title === from.defaultTitle;
  if (placeholder) {
    ops.push({ op: "replace", path: "/title", value: to.defaultTitle });
    // A poster with no name prints none; a list always prints its title.
    if (to.layout === "poster" && !menu.titleUnset) ops.push({ op: "add", path: "/titleUnset", value: true });
    if (to.layout === "list" && menu.titleUnset) ops.push({ op: "remove", path: "/titleUnset" });
  }
  return ops;
}

/**
 * What the layout is built from: the kind, the parts in order, the sections that have items, and the optional lines.
 * When an edit changes it, every format is laid out again; otherwise the text is fitted again in place.
 */
export function structureKey(menu: MenuDocument): string {
  return JSON.stringify([
    menu.kind,
    menu.titleUnset ?? false,
    menu.blockOrder.map((id) => [id, menu.blocks[id]!.type, menu.blocks[id]!.type === "text" ? (menu.blocks[id] as { role: string }).role : ""]),
    // An empty section has no place in the layout until it gets an item, and loses it with its last.
    menu.sectionOrder.map((id) => [id, menu.sections[id]!.order.some((item) => menu.items[item]?.available)]),
    Boolean(menu.subtitle),
    menu.notes.length > 0,
  ]);
}
