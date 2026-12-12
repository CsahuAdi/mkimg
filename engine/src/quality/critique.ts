import * as z from "zod";
import type { Box } from "../export/export";
import type { RequestImage, StructuredModel, Usage } from "../llm/model";
import type { Scene } from "../schema";

export const CRITIQUE_CATEGORIES = ["hierarchy", "balance", "whitespace", "alignment", "ai-look", "legibility", "photo"] as const;

/** What the critic returns. Lists, and node ids from the list it was given: code checks both. */
export const CritiqueOutput = z.object({
  verdict: z.enum(["ready", "needs-work"]).default("ready").describe("ready: a designer would hand this page over as it is"),
  issues: z.array(
    z.object({
      nodeId: z.string().nullable().describe("The id of the element at fault, from the list given; null for the page as a whole"),
      category: z.enum(CRITIQUE_CATEGORIES),
      severity: z.enum(["major", "minor"]).describe("major: a designer would not hand this over; minor: a polish note"),
      problem: z.string().describe("What is wrong, in one sentence a shop owner would understand"),
      suggestion: z.string().describe("The layout change that would fix it: move, resize, realign, reorder, restyle the list"),
    }),
  ),
});
export type CritiqueOutput = z.infer<typeof CritiqueOutput>;
export type CritiqueIssue = CritiqueOutput["issues"][number];

export const CRITIQUE_SYSTEM = `You are a senior graphic designer reviewing a small business's design (a menu, price list, poster or social post) before it goes to the owner. You see the rendered page and a list of its elements with ids and boxes.

Judge only the design, against this rubric:
- hierarchy: the main message reads first (the name on a menu, the headline or offer on a poster), then headings, then details; nothing competes with it.
- balance: weight is spread with intent; no heavy corner against an empty one; columns look deliberate.
- whitespace: room around blocks is consistent; nothing cramped; no large empty area that looks like a mistake.
- alignment: edges line up on the grid; prices align down a column; nothing sits a little off.
- ai-look: the tells of generated design: centre-everything layouts, gradients, drop shadows, emoji, decoration for its own sake, generic stock feel.
- legibility: text is easy to read at its size, over its background.
- photo: the photo suits the business and the occasion, its crop shows its subject clearly (not a sliver of something cut off), and it sits with the colours and type instead of fighting them. A photo-focus fix moves what the crop keeps.

Look for each of these before you answer; each one you find is major:
- An empty area a reader would notice: more than about a fifth of the page with nothing in it, at the bottom, at the top or between blocks. The measurements below say how much of the page is empty; trust them.
- Text far smaller than the page has room for, beside such an empty area.
- A band, box or panel of colour with nothing in it.
- A photo cut to a thin strip, or cropped so its subject is lost.
- Two elements fighting to be read first.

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
  const measured = emptySpace(scene, boxes);
  return `Review this ${scene.format} in the ${scene.style.id} style.

Measurements: the content ends ${measured.endPct}% of the way down the page${measured.endPct < 80 ? `, leaving the bottom ${100 - measured.endPct}% empty` : ""}; the largest empty gap between blocks is ${measured.gapPct}% of the page's height.

The image is ${image.width} × ${image.height} pixels for a ${canvas.w} × ${canvas.h} ${canvas.unit} page. Boxes below are in ${canvas.unit}, from the top left. The page has a ${canvas.grid.cols}-column, ${canvas.grid.rows}-row grid with a ${canvas.grid.margin} ${canvas.unit} margin.

<elements>
${JSON.stringify(elements, null, 1)}
</elements>`;
}

/** How much of the page is empty: where the content ends, and the largest gap between blocks, in % of its height. */
export function emptySpace(scene: Scene, boxes: Record<string, Box>): { endPct: number; gapPct: number } {
  const { h } = scene.canvas;
  // What reads as content: not backgrounds, and not the groups that only hold other elements.
  const spans = Object.entries(scene.nodes)
    .filter(([id, n]) => boxes[id] && n.type !== "group" && !(n.type === "image" && n.asset === "background") && (n.page ?? 0) === 0)
    .map(([id]) => [boxes[id]!.y, boxes[id]!.y + boxes[id]!.h] as const)
    .sort((a, b) => a[0] - b[0]);
  if (!spans.length) return { endPct: 0, gapPct: 100 };
  let end = spans[0]![1];
  let gap = 0;
  for (const [top, bottom] of spans.slice(1)) {
    gap = Math.max(gap, top - end);
    end = Math.max(end, bottom);
  }
  const pct = (v: number) => Math.round((v / h) * 100);
  return { endPct: Math.min(100, pct(end + scene.canvas.grid.margin)), gapPct: Math.max(0, pct(gap)) };
}
