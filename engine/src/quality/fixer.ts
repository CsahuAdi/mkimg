import * as z from "zod";
import type { StructuredModel, Usage } from "../llm/model";
import { applySceneOps, EditRejected } from "../patch/apply";
import type { PatchOp, Scene } from "../schema";

/**
 * The fixer's vocabulary: layout moves only. It cannot touch the menu's words or prices
 * (principle 8), the style's colours or fonts (principle 3), or anything the owner placed by hand.
 * Code turns each action into patch operations and checks it first.
 */
const Span = z.object({ first: z.int().min(1), last: z.int().min(1) });
const node = z.string().describe("Element id from the list");

export const FixAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("move"), nodeId: node, cols: Span, rows: Span }).describe("Place an element on a new grid span; also resizes it"),
  z.object({ action: z.literal("align"), nodeId: node, align: z.enum(["start", "center", "end"]) }).describe("Horizontal alignment of a text element"),
  z.object({ action: z.literal("valign"), nodeId: node, valign: z.enum(["start", "center", "end"]) }).describe("Where content sits vertically in its span"),
  z.object({ action: z.literal("list-style"), nodeId: node, variant: z.enum(["dotted-leader", "ruled", "stacked"]) }).describe("How a list draws dish lines"),
  z.object({ action: z.literal("list-columns"), nodeId: node, columns: z.int().min(1).max(4) }).describe("Flow one list into several columns"),
  z.object({ action: z.literal("photo-mask"), nodeId: node, mask: z.enum(["none", "rounded", "circle"]) }),
  z.object({ action: z.literal("photo-focus"), nodeId: node, x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).describe("Point of the photo kept in view when cropped"),
  z.object({ action: z.literal("layer"), nodeId: node, z: z.int().min(-10).max(10) }).describe("Stacking order: higher draws on top"),
  z.object({ action: z.literal("reorder"), nodeId: node, children: z.array(z.string()) }).describe("New order of the sections inside a column group: the same ids, reordered"),
]);
export type FixAction = z.infer<typeof FixAction>;

export const FixOutput = z.object({
  actions: z.array(FixAction),
  unresolved: z
    .array(z.object({ issue: z.int().describe("The issue's number"), note: z.string().describe("For the owner: why no layout change fixes it, and what they could do") }))
    .describe("Issues the actions do not address"),
});
export type FixOutput = z.infer<typeof FixOutput>;

/** One issue as the fixer sees it: from a code check or the vision critique. */
export interface ReviewIssue {
  n: number;
  source: "check" | "critique";
  kind: string;
  nodeId?: string;
  detail: string;
  suggestion?: string;
}

export const FIX_SYSTEM = `You fix layout problems in a small business's design (a menu, poster or social post). You get the problems, the page's elements on its grid, and a fixed set of actions. Code applies your actions, refits the text with the real fonts, and checks the page again.

Actions
${FixAction.options.map((o) => `- ${o.shape.action.value}: ${o.description ?? ""}`.trim()).join("\n")}

Rules
- Use the fewest actions that fix the problems. Keep everything else where it is.
- Grid spans count tracks from 1 and include both ends; stay inside the grid.
- Do not put text, lists or QR codes on top of each other. A photo may sit behind text only if the text stays readable.
- You cannot change the menu's words or prices, the colours, the fonts, or any element the owner placed (placedBy: owner). Problems those would need go in unresolved, with a note for the owner in plain words.
- Text size is not yours to set: the fitter sizes text to its span after your moves. Give crowded text a larger span instead.
- If earlier actions were rejected, the reasons are listed: do not repeat them.`;

const PROPERTY: Record<FixAction["action"], string[]> = {
  move: ["position", "size"],
  align: ["align"],
  valign: ["valign"],
  "list-style": ["variant"],
  "list-columns": ["columns"],
  "photo-mask": ["mask"],
  "photo-focus": ["focal"],
  layer: ["z"],
  reorder: ["children"],
};

const NODE_TYPES: Partial<Record<FixAction["action"], string[]>> = {
  align: ["text"],
  "list-style": ["item-list"],
  "list-columns": ["item-list"],
  "photo-mask": ["image"],
  "photo-focus": ["image"],
  reorder: ["group"],
};

export interface Converted {
  ops: PatchOp[];
  applied: FixAction[];
  rejected: { action: FixAction; reason: string }[];
}

/** Checks each action and turns the good ones into patch operations, in order. */
export function actionsToOps(scene: Scene, actions: FixAction[]): Converted {
  let current = scene;
  const out: Converted = { ops: [], applied: [], rejected: [] };
  for (const action of actions) {
    const reject = (reason: string) => out.rejected.push({ action, reason });
    const n = current.nodes[action.nodeId];
    if (!n) {
      reject(`There is no element "${action.nodeId}"`);
      continue;
    }
    if (n.placement === "manual") {
      reject(`"${action.nodeId}" was placed by the owner; the checker only flags it`);
      continue;
    }
    const owned = PROPERTY[action.action].filter((p) => n.userSet.includes(p));
    if (owned.length) {
      reject(`The owner set ${owned.join(" and ")} on "${action.nodeId}"`);
      continue;
    }
    const types = NODE_TYPES[action.action];
    if (types && !types.includes(n.type)) {
      reject(`${action.action} works on ${types.join(" or ")} elements; "${action.nodeId}" is ${n.type === "image" ? "an" : "a"} ${n.type}`);
      continue;
    }
    const base = `/nodes/${pointer(action.nodeId)}`;
    let ops: PatchOp[];
    switch (action.action) {
      case "move":
        if (!n.slot) {
          reject(`"${action.nodeId}" sits inside a group; move the group instead`);
          continue;
        }
        ops = [{ op: "replace", path: `${base}/slot`, value: { col: [action.cols.first, action.cols.last], row: [action.rows.first, action.rows.last] } }];
        break;
      case "align":
        ops = [{ op: "add", path: `${base}/align`, value: action.align }];
        break;
      case "valign":
        ops = [{ op: "add", path: `${base}/valign`, value: action.valign }];
        break;
      case "list-style":
        ops = [{ op: "add", path: `${base}/variant`, value: action.variant }];
        break;
      case "list-columns":
        ops = [{ op: "add", path: `${base}/columns`, value: action.columns }];
        break;
      case "photo-mask":
        ops = [{ op: "add", path: `${base}/mask`, value: action.mask }];
        break;
      case "photo-focus":
        if (n.type !== "image") continue;
        ops = [{ op: "add", path: `/assets/${pointer(n.asset)}/focal`, value: [action.x, action.y] }];
        break;
      case "layer":
        ops = [{ op: "add", path: `${base}/z`, value: action.z }];
        break;
      case "reorder": {
        if (n.type !== "group") continue;
        const same = [...action.children].sort().join() === [...n.children].sort().join();
        if (!same) {
          reject(`reorder must list exactly the group's own children: ${n.children.join(", ")}`);
          continue;
        }
        ops = [{ op: "replace", path: `${base}/children`, value: action.children }];
        break;
      }
    }
    try {
      current = applySceneOps(current, ops);
    } catch (err) {
      const details = err instanceof EditRejected && Array.isArray(err.details) ? (err.details as { message: string }[]).map((d) => d.message).join("; ") : (err as Error).message;
      reject(details);
      continue;
    }
    out.ops.push(...ops);
    out.applied.push(action);
  }
  return out;
}

/** Asks the model for actions that address the issues. */
export async function proposeFixes(args: {
  model: StructuredModel;
  scene: Scene;
  issues: ReviewIssue[];
  rejected?: Converted["rejected"];
}): Promise<{ output: FixOutput; usage: Usage }> {
  const result = await args.model.generate({ task: "fix", system: FIX_SYSTEM, user: fixRequest(args.scene, args.issues, args.rejected ?? []), schema: FixOutput, effort: "medium" });
  return { output: result.output, usage: result.usage };
}

export function fixRequest(scene: Scene, issues: ReviewIssue[], rejected: Converted["rejected"]): string {
  const { grid } = scene.canvas;
  const elements = Object.entries(scene.nodes).map(([id, n]) => ({
    id,
    type: n.type,
    placedBy: n.placement === "manual" ? "owner" : "layout",
    ...(n.slot ? { cols: n.slot.col, rows: n.slot.row } : {}),
    ...(n.z ? { z: n.z } : {}),
    ...(n.type === "text" ? { role: n.role, align: n.align } : {}),
    ...(n.type === "item-list" ? { section: n.bind.split("/").pop(), variant: n.variant, columns: n.columns } : {}),
    ...(n.type === "group" ? { holds: n.children } : {}),
    ...(n.type === "image" ? { mask: n.mask } : {}),
    ...(n.userSet.length ? { ownerSet: n.userSet } : {}),
  }));
  return `Fix these problems in the ${scene.format} (${grid.cols} columns × ${grid.rows} rows).

<problems>
${issues.map((i) => `${i.n}. [${i.source}: ${i.kind}] ${i.nodeId ? `${i.nodeId}: ` : ""}${i.detail}${i.suggestion ? ` Suggested: ${i.suggestion}` : ""}`).join("\n")}
</problems>

<elements>
${JSON.stringify(elements, null, 1)}
</elements>${
    rejected.length
      ? `

Rejected last time:
${rejected.map((r) => `- ${JSON.stringify(r.action)}: ${r.reason}`).join("\n")}`
      : ""
  }`;
}

function pointer(segment: string): string {
  return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}
