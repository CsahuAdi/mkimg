import * as z from "zod";
import type { Box } from "../export/export";
import type { RequestImage, StructuredModel, Usage } from "../llm/model";
import type { Scene } from "../schema";

export const CRITIQUE_CATEGORIES = ["hierarchy", "balance", "whitespace", "alignment", "ai-look", "legibility"] as const;

/** What the critic returns. Lists, and node ids from the list it was given: code checks both. */
export const CritiqueOutput = z.object({
  issues: z.array(
    z.object({
      nodeId: z.string().nullable().describe("The id of the element at fault, from the list given; null for the page as a whole"),
      category: z.enum(CRITIQUE_CATEGORIES),
      severity: z.enum(["major", "minor"]).describe("major: a designer would not hand this over; minor: a polish note"),
      problem: z.string().describe("What is wrong, in one sentence a restaurant owner would understand"),
      suggestion: z.string().describe("The layout change that would fix it: move, resize, realign, reorder, restyle the list"),
    }),
  ),
});
export type CritiqueOutput = z.infer<typeof CritiqueOutput>;
export type CritiqueIssue = CritiqueOutput["issues"][number];

export const CRITIQUE_SYSTEM = `You are a senior graphic designer reviewing a restaurant menu layout before it goes to the owner. You see the rendered page and a list of its elements with ids and boxes.

Judge only the design, against this rubric:
- hierarchy: the restaurant name reads first, then section headings, then dishes and prices; nothing competes with the name.
- balance: weight is spread with intent; no heavy corner against an empty one; columns look deliberate.
- whitespace: room around blocks is consistent; nothing cramped; no large empty area that looks like a mistake.
- alignment: edges line up on the grid; prices align down a column; nothing sits a little off.
- ai-look: the tells of generated design: centre-everything layouts, gradients, drop shadows, emoji, decoration for its own sake, generic stock feel.
- legibility: text is easy to read at its size, over its background.

Rules
- Report only problems you can see in this image. An empty list is the right answer for a good layout; do not invent issues to have something to say.
- Tie each issue to the element at fault, by its id from the list. Use null only for a page-wide problem.
- Do not comment on the menu's words, dishes or prices: they are the owner's. Do not comment on spelling or language.
- A grey box labelled "Your photo here" is a placeholder for the owner's photo: judge its size and place, not its look.
- Text, lists and QR codes have already passed code checks for overflow, overlap, margins and contrast; report those only if you still see them.
- major means a designer would not hand this over; minor is polish.`;

export interface CritiqueResult {
  issues: CritiqueIssue[];
  /** Issues whose node id was not on the page; kept, as page-wide, so nothing is lost. */
  unknownIds: string[];
  usage?: Usage;
}

/** One vision pass over a rendered scene. */
export async function critique(args: { model: StructuredModel; scene: Scene; boxes: Record<string, Box>; image: RequestImage & { width: number; height: number } }): Promise<CritiqueResult> {
  const { scene } = args;
  const result = await args.model.generate({
    task: "critique",
    system: CRITIQUE_SYSTEM,
    user: critiqueRequest(scene, args.boxes, args.image),
    schema: CritiqueOutput,
    effort: "medium",
    images: [{ mediaType: args.image.mediaType, data: args.image.data }],
  });
  const unknownIds: string[] = [];
  const issues = result.output.issues.map((issue) => {
    if (issue.nodeId === null || scene.nodes[issue.nodeId]) return issue;
    unknownIds.push(issue.nodeId);
    return { ...issue, nodeId: null };
  });
  return { issues, unknownIds, usage: result.usage };
}

export function critiqueRequest(scene: Scene, boxes: Record<string, Box>, image: { width: number; height: number }): string {
  const { canvas } = scene;
  const elements = Object.entries(scene.nodes).map(([id, node]) => {
    const b = boxes[id];
    return {
      id,
      type: node.type,
      ...("role" in node ? { role: node.role } : {}),
      ...(node.type === "item-list" ? { section: node.bind.split("/").pop() } : {}),
      ...(node.type === "group" ? { holds: node.children } : {}),
      placedBy: node.placement === "manual" ? "owner" : "layout",
      ...(node.slot ? { grid: { cols: node.slot.col, rows: node.slot.row } } : {}),
      ...(b ? { box: { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) } } : {}),
    };
  });
  return `Review this ${scene.format} in the ${scene.style.id} style.

The image is ${image.width} × ${image.height} pixels for a ${canvas.w} × ${canvas.h} ${canvas.unit} page. Boxes below are in ${canvas.unit}, from the top left. The page has a ${canvas.grid.cols}-column, ${canvas.grid.rows}-row grid with a ${canvas.grid.margin} ${canvas.unit} margin.

<elements>
${JSON.stringify(elements, null, 1)}
</elements>`;
}
