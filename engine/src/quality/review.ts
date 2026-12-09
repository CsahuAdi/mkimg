import type { Browser } from "playwright";
import { openScenePage, type Issue } from "../export/export";
import { fitScene } from "../fit/fitter";
import { isFatalModelError, type StructuredModel, type Usage } from "../llm/model";
import { applySceneOps } from "../patch/apply";
import type { RenderInput, RenderOptions } from "../renderer";
import type { PatchOp, Scene } from "../schema";
import { critique, type CritiqueIssue } from "./critique";
import { actionsToOps, proposeFixes, type Converted, type FixAction, type ReviewIssue } from "./fixer";

/** Issues no layout change can fix. They go to the owner as notes; the fixer never sees them. */
const FOR_OWNER = new Set<Issue["kind"]>(["missing-price", "missing-glyph", "low-resolution", "font-not-loaded", "empty-binding"]);

export interface Evaluation {
  /** Every code check finding. */
  checks: Issue[];
  /** Code findings the fixer may act on. */
  fixable: Issue[];
  /** The vision critique, when it ran: only once the code checks pass. */
  critique?: CritiqueIssue[];
  /** Why the critique did not run when it should have (the model failed); the review goes on without it. */
  critiqueError?: string;
}

export interface ReviewRound {
  round: number;
  /** What the fixer was asked to fix. */
  issues: ReviewIssue[];
  actions: FixAction[];
  rejected: Converted["rejected"];
  /** Applied, refit included; empty when the round was reverted or nothing applied. */
  ops: PatchOp[];
  outcome: "improved" | "reverted" | "no-change";
}

export interface OwnerNote {
  nodeId?: string;
  text: string;
}

export interface ReviewResult {
  scene: Scene;
  final: Evaluation;
  rounds: ReviewRound[];
  /** What is left for the owner, in plain words: problems the checker could not fix, and why. */
  notes: OwnerNote[];
  /** No fixable code issue and no major critique issue remain. */
  clean: boolean;
  usage: Usage[];
}

/**
 * The quality loop: code checks, then vision critique once the code checks pass, then the fixer's
 * patches, refit and re-check. At most `maxRounds` fix rounds. A round that leaves the page worse
 * is reverted. Runs before the owner first sees a design; after that, issues are only flagged.
 */
export async function reviewScene(args: {
  model?: StructuredModel;
  browser: Browser;
  input: RenderInput;
  maxRounds?: number;
  /** Turn the vision critique off, for code-only checking. */
  vision?: boolean;
  resolveAsset?: RenderOptions["resolveAsset"];
}): Promise<ReviewResult> {
  const { model, browser } = args;
  const maxRounds = args.maxRounds ?? 3;
  const vision = args.vision ?? true;
  const usage: Usage[] = [];
  const rounds: ReviewRound[] = [];
  const ownerNotes = new Map<number, string>();

  const evaluate = async (scene: Scene): Promise<Evaluation> => {
    const sp = await openScenePage(browser, { ...args.input, scene }, { resolveAsset: args.resolveAsset });
    try {
      const { issues, boxes } = await sp.measure({ full: true });
      const fixable = issues.filter((i) => !FOR_OWNER.has(i.kind));
      if (fixable.length || !vision || !model) return { checks: issues, fixable };
      const image = await sp.image();
      try {
        const result = await critique({ model, scene, boxes, image });
        if (result.usage) usage.push(result.usage);
        return { checks: issues, fixable, critique: result.issues };
      } catch (err) {
        if (isFatalModelError(err)) throw err;
        return { checks: issues, fixable, critiqueError: (err as Error).message };
      }
    } finally {
      await sp.close();
    }
  };

  let scene = args.input.scene;
  let current = await evaluate(scene);
  let rejected: Converted["rejected"] = [];
  let lastIssues: ReviewIssue[] = [];

  for (let round = 1; round <= maxRounds && model; round++) {
    const issues = targets(current);
    if (issues.length === 0) break;
    lastIssues = issues;
    let actions: FixAction[];
    try {
      const fix = await proposeFixes({ model, scene, issues, rejected });
      usage.push(fix.usage);
      actions = fix.output.actions;
      for (const u of fix.output.unresolved) ownerNotes.set(u.issue, u.note);
    } catch (err) {
      if (isFatalModelError(err)) throw err;
      rounds.push({ round, issues, actions: [], rejected: [], ops: [], outcome: "no-change" });
      continue;
    }
    const converted = actionsToOps(scene, actions);
    if (converted.ops.length === 0) {
      rounds.push({ round, issues, actions, rejected: converted.rejected, ops: [], outcome: "no-change" });
      rejected = converted.rejected;
      if (actions.length === 0) break; // The fixer has nothing more to try.
      continue;
    }
    // Moves change the room text has, so the fitter sizes the text again.
    const moved = applySceneOps(scene, converted.ops);
    const fit = await fitScene(browser, { ...args.input, scene: moved }, { fullCheck: false });
    const candidate = applySceneOps(moved, fit.ops);
    const next = await evaluate(candidate);
    if (score(next) >= score(current)) {
      const reason = `applied together, these made the page no better (${describe(next)} before ${describe(current)})`;
      rejected = [...converted.rejected, ...converted.applied.map((action) => ({ action, reason }))];
      rounds.push({ round, issues, actions, rejected, ops: [], outcome: "reverted" });
      continue;
    }
    rounds.push({ round, issues, actions, rejected: converted.rejected, ops: [...converted.ops, ...fit.ops], outcome: "improved" });
    rejected = converted.rejected;
    scene = candidate;
    current = next;
  }

  const notes = ownerNotesFor(current, lastIssues, ownerNotes);
  return { scene, final: current, rounds, notes, clean: targets(current).length === 0, usage };
}

/** What the fixer works on: code findings first; the critique's major points once the code is clean. */
function targets(e: Evaluation): ReviewIssue[] {
  if (e.fixable.length) {
    return e.fixable.map((i, n) => ({ n: n + 1, source: "check" as const, kind: i.kind, ...(i.nodeId ? { nodeId: i.nodeId } : {}), detail: i.detail }));
  }
  return (e.critique ?? [])
    .filter((c) => c.severity === "major")
    .map((c, n) => ({ n: n + 1, source: "critique" as const, kind: c.category, ...(c.nodeId ? { nodeId: c.nodeId } : {}), detail: c.problem, suggestion: c.suggestion }));
}

/** Lower is better. A code problem outweighs any number of design notes. */
function score(e: Evaluation): number {
  const majors = (e.critique ?? []).filter((c) => c.severity === "major").length;
  return e.fixable.length * 100 + majors * 10 + (e.critique ?? []).length;
}

function describe(e: Evaluation): string {
  const majors = (e.critique ?? []).filter((c) => c.severity === "major").length;
  return `${e.fixable.length} check problem(s), ${majors} major design note(s)`;
}

function ownerNotesFor(e: Evaluation, lastIssues: ReviewIssue[], fixerNotes: Map<number, string>): OwnerNote[] {
  const notes: OwnerNote[] = [];
  for (const i of e.checks.filter((c) => FOR_OWNER.has(c.kind))) notes.push({ ...(i.nodeId ? { nodeId: i.nodeId } : {}), text: i.detail });
  const open = targets(e);
  for (const issue of open) {
    // The fixer's own explanation, when it gave one for the same problem.
    const earlier = lastIssues.find((l) => l.kind === issue.kind && l.nodeId === issue.nodeId);
    const why = earlier ? fixerNotes.get(earlier.n) : undefined;
    notes.push({ ...(issue.nodeId ? { nodeId: issue.nodeId } : {}), text: why ? `${issue.detail} ${why}` : issue.detail });
  }
  return notes;
}
