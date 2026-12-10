import * as z from "zod";
import { slug } from "../brief/parser";
import { EditRejected } from "../patch/apply";
import { Block, Id, MenuDocument, PatchOp, Scene } from "../schema";

/** What the checker found on one format, as the editor shows it: flagged, never silently fixed. */
export const ProjectIssue = z.object({
  kind: z.string().min(1),
  nodeId: z.string().optional(),
  itemId: z.string().optional(),
  detail: z.string(),
});
export type ProjectIssue = z.infer<typeof ProjectIssue>;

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
  z.object({ type: z.literal("add-dish"), section: Id, name: z.string().trim().min(1), amount: z.number().nonnegative().optional() }),
  z.object({ type: z.literal("remove-dish"), item: Id }),
  z.object({ type: z.literal("set-title"), title: z.string().trim().min(1) }),
  /** A poster line: the headline, the offer, a date. Its role stays; only the words change. */
  z.object({ type: z.literal("set-block-text"), block: Id, text: z.string().trim().min(1) }),
  /** A call to action's link, which its QR codes follow; null removes the link and the QR codes. */
  z.object({ type: z.literal("set-block-url"), block: Id, url: z.url().nullable() }),
  /** A whole block, for figures: a stat's number, a chart's rows, the steps, a table's cells. Its type stays. */
  z.object({ type: z.literal("set-block"), block: Id, value: Block }),
]);
export type ContentAction = z.infer<typeof ContentAction>;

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
    case "set-title":
      return [{ op: "replace", path: "/title", value: action.title }, ...(menu.titleUnset ? [{ op: "remove" as const, path: "/titleUnset" }] : [])];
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
      if (!["stat", "chart", "steps", "table"].includes(block.type)) throw new EditRejected("Change a line's words with set-block-text, and a link with set-block-url");
      if (block.type !== action.value.type) throw new EditRejected(`"${action.block}" is a ${block.type}; it cannot become a ${action.value.type}`);
      const value = action.value;
      if (value.type === "table" && value.rows.some((r) => r.length !== value.head.length)) {
        throw new EditRejected("Every row needs one cell per column");
      }
      return [{ op: "replace", path: `/blocks/${action.block}`, value }];
    }
    case "add-dish": {
      const section = menu.sections[action.section];
      if (!section) throw new EditRejected(`No section "${action.section}"`);
      const root = slug(action.name) || "dish";
      let id = root;
      for (let n = 2; menu.items[id]; n++) id = `${root}-${n}`;
      const value = { name: action.name, prices: action.amount === undefined ? [] : [{ amount: action.amount }], available: true, tags: [], addons: [] };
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
