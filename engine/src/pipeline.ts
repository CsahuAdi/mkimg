import type { Browser } from "playwright";
import { parseBrief, type BriefResult } from "./brief/parser";
import type { Brief, StyleId } from "./brief/schema";
import type { FormatId } from "./compose/formats";
import type { StructuredModel } from "./llm/model";
import { planScene, type PlanResult } from "./plan/planner";
import { reviewScene, type ReviewResult } from "./quality/review";
import { getStyle } from "./styles";

/** One format's result: the plan, and the quality review that ran on it. `scene` is the final one. */
export type ComposedScene = PlanResult & { review?: ReviewResult };

export interface ComposeResult {
  status: "done" | "needs-answers" | "brief-failed";
  brief: BriefResult;
  scenes: ComposedScene[];
}

/**
 * Phase 1 end to end: the owner's input becomes a checked brief, then one planned, built and
 * fitted scene per format. Without a planner model, layouts come from the rule-based planner.
 */
export async function compose(args: {
  browser: Browser;
  input: string;
  /** Parses the brief; and plans layouts unless `planner` is given. */
  model: StructuredModel;
  /** Plans layouts. Defaults to `model`; pass null for the rule-based planner only. */
  planner?: StructuredModel | null;
  /** Critiques and fixes each scene. Defaults to `model`; pass null to skip the quality loop. */
  reviewer?: StructuredModel | null;
  formats?: FormatId[];
  style?: StyleId;
}): Promise<ComposeResult> {
  const brief = await parseBrief(args.model, args.input);
  if (!brief.brief) return { status: "brief-failed", brief, scenes: [] };
  return { ...(await composeFromBrief({ ...args, brief: brief.brief })), brief };
}

export async function composeFromBrief(args: {
  browser: Browser;
  brief: Brief;
  model?: StructuredModel;
  planner?: StructuredModel | null;
  reviewer?: StructuredModel | null;
  formats?: FormatId[];
  style?: StyleId;
  /** Lay every format out without a photo slot. */
  noPhoto?: boolean;
}): Promise<Omit<ComposeResult, "brief">> {
  const { brief } = args;
  // Nothing to show yet: the brief's questions come first.
  if (Object.keys(brief.menu.items).length === 0 && brief.menu.blockOrder.length === 0) return { status: "needs-answers", scenes: [] };
  const planner = args.planner === null ? undefined : (args.planner ?? args.model);
  const reviewer = args.reviewer === null ? undefined : (args.reviewer ?? args.model);
  const scenes: ComposedScene[] = [];
  for (const format of args.formats ?? brief.formats) {
    const planned: ComposedScene = await planScene({ model: planner, browser: args.browser, brief, format, style: args.style, ...(args.noPhoto ? { noPhoto: true } : {}) });
    if (planned.scene && reviewer) {
      const review = await reviewScene({ model: reviewer, browser: args.browser, input: { menu: brief.menu, scene: planned.scene, style: getStyle(planned.style) } });
      planned.review = review;
      planned.scene = review.scene;
      planned.issues = review.final.checks;
    }
    scenes.push(planned);
  }
  return { status: "done", scenes };
}
