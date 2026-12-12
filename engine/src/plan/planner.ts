import type { Browser } from "playwright";
import type { Brief, StyleId } from "../brief/schema";
import { balanceColumns, defaultPlan, promoSections } from "../compose/auto";
import { buildScene, checkPlan, COMPOSITION_IDS, COMPOSITIONS, compositionsFor, HERO_SIZES, LayoutPlan, type CompositionId } from "../compose/compositions";
import { summarizeSections } from "../compose/content";
import { listPagesNeeded, pagesNeeded } from "../compose/paginate";
import { FORMATS, type FormatId } from "../compose/formats";
import type { Issue } from "../export/export";
import { fitScene, type FitResult } from "../fit/fitter";
import { isFatalModelError, ModelError, type StructuredModel, type Usage } from "../llm/model";
import { applySceneOps } from "../patch/apply";
import { blockStrings, Scene } from "../schema";
import { kindOf } from "../kinds";
import { getStyle } from "../styles";

/**
 * Issues no layout can fix: a missing price is the owner's to settle, a missing glyph is the style's
 * fonts, a blurry photo is the upload. They go to the user; they do not count against a plan.
 */
const NOT_LAYOUT = new Set<Issue["kind"]>(["missing-price", "missing-glyph", "low-resolution"]);
export const layoutIssues = (issues: Issue[]) => issues.filter((i) => !NOT_LAYOUT.has(i.kind));

/** Problems that mean the plan put too much in too little space: the planner should choose again. */
const LAYOUT_PROBLEMS = new Set<Issue["kind"]>(["overflow", "price-wrapped", "qr-too-small", "off-page", "overlap", "outside-margin", "unsafe-area", "dropped-content", "repeated-content", "small-type"]);

export const PLAN_SYSTEM = `You are the art director for a design tool that makes menus, price lists and posters. For one format, you choose a composition from the style's layout grammar and set its parameters. Code turns your plan into a grid layout, fits the text with the real fonts, and checks it, so you never give positions or sizes.

Compositions
${COMPOSITION_IDS.map((id) => {
  const c = COMPOSITIONS[id];
  return `- ${id}: ${c.description} Formats: ${c.formats.join(", ")}. Styles: ${c.styles.join(", ")}. Columns: ${c.minColumns} to ${c.maxColumns}. Photo: ${c.heroes.join(", ")}.`;
}).join("\n")}

How to choose
- The full menu (role full-menu) shows every section. A promo (role promo) shows a selection: pick sections that make a good offer and fit at a glance. A heading counts as a line; keep promos to about 8 lines on a post, 10 on a story, 14 on a table tent and 22 on an A5 card.
- columns lists section ids per column, left to right; within a column, sections run top to bottom. Keep the menu's order where you can, and balance the columns by lines.
- Sections with price variants (half/full) have wide lines: prefer fewer, wider columns for them.
- Long menus (25 dishes or more) on A4 need the room: text-only, or a small photo.
- The photo is a placeholder until the owner adds one; size it for the composition, not for a particular dish.
- listVariant: dotted-leader is the default; ruled suits clean-modern with short lists; stacked puts prices under names and suits narrow single columns with long names.
- qr: true only when the brief has a menu URL and the format has room (A4, A5, table tent).
- Content you were not given does not exist: never refer to dishes or sections by anything but their ids.
- pages: leave it out for one page. A full menu too long for one page at a readable size runs to 2 pages (both sides of the sheet) rather than squeezing into small type. On a list that runs across pages, every section is shown in order and columns gives only how many columns each page has; the first page uses the composition, the rest repeat the title small. offset-hero does not run across pages.

Posters (offers, events, announcements)
- Use only the poster compositions listed in the request. Their parts (headline, offer, dates, place, call to action, fine print) are placed by code in a fixed order; you choose the composition, the photo size and which sections, if any, to list.
- columns may be empty. List items only when the poster is about them, at most 2 columns and about 8 lines on a post or table tent.
- poster-type when there is no photo worth showing or the poster is already busy; poster-photo when a photo carries the mood; poster-band for a sale or deal whose offer line is the message.
- qr: true only when the brief has a link and the format is printed (A4, A5, table tent).
- pages: leave it out for one page. When a poster has more than one page holds at a readable size (several figures, a long table or many steps), set 2 or more, up to the format's maxPages: a carousel for posts, slides for a slide, both sides for A4 and A5. Code splits the content across them in order, with nothing left out; the first page leads with the headline and the last closes with the call to action. Prefer more pages to leaving content out or squeezing it small.

If a previous plan failed, its problems are listed. Fix them: fewer or different sections, more or fewer columns, a smaller photo, another composition, or more pages.`;

export interface PlanAttempt {
  source: "model" | "rules";
  plan?: LayoutPlan;
  /** Rule or schema errors, before any layout. */
  errors: string[];
  /** Layout problems still there after fitting. */
  issues: Issue[];
  /** The request failed on the way (an overloaded model, a timeout): the model gave no answer. */
  transport?: boolean;
}

export interface PlanResult {
  format: FormatId;
  style: StyleId;
  scene?: Scene;
  plan?: LayoutPlan;
  fit?: FitResult;
  /** Every issue in the chosen scene; empty means it is ready to show. */
  issues: Issue[];
  attempts: PlanAttempt[];
  /** The model's first plan passed the rules and the schema. */
  firstPassValid: boolean;
  /** ...and after fitting it had no layout issues (content issues such as a missing price do not count). */
  firstPassClean: boolean;
  usedFallback: boolean;
  usage: Usage[];
}

interface Evaluated {
  errors: string[];
  scene?: Scene;
  fit?: FitResult;
  issues: Issue[];
}

export async function planScene(args: {
  model?: StructuredModel;
  browser: Browser;
  brief: Brief;
  format: FormatId;
  style?: StyleId;
  retries?: number;
  /** The owner chose how many pages: every plan tried runs to exactly that many. */
  pages?: number;
  /** The owner chose the composition: every plan tried uses it. */
  composition?: CompositionId;
  /** The owner wants no photo: every plan tried has no photo slot. */
  noPhoto?: boolean;
}): Promise<PlanResult> {
  const { browser, brief, format } = args;
  const styleId = args.style ?? brief.style;
  const style = getStyle(styleId);
  const retries = args.retries ?? 3;
  const attempts: PlanAttempt[] = [];
  const usage: Usage[] = [];
  const overrides = brief.accentColor ? { accent: brief.accentColor } : {};

  const fixed = (plan: LayoutPlan): LayoutPlan => {
    let out = args.pages ? { ...plan, pages: args.pages } : plan;
    if (args.composition && out.composition !== args.composition) {
      // Another composition takes its own photo sizes; the chosen one's largest is the default.
      const heroes = COMPOSITIONS[args.composition].heroes;
      out = { ...out, composition: args.composition, hero: heroes.includes(out.hero) ? out.hero : heroes[0]! };
    }
    if (args.noPhoto && out.hero !== "none") {
      // Without a photo, a composition built around one gives way to the nearest one built without. A
      // format with none (a square menu post) keeps the smallest slot, which the owner's pattern fills.
      const bare = COMPOSITIONS[out.composition].heroes.includes("none")
        ? out.composition
        : compositionsFor(format, styleId, kindOf(brief.menu).layout).find((id) => COMPOSITIONS[id].heroes.includes("none"));
      out = bare ? { ...out, composition: bare, hero: "none" } : { ...out, hero: COMPOSITIONS[out.composition].heroes[0]! };
    }
    return out;
  };
  const evaluate = async (plan: LayoutPlan): Promise<Evaluated> => {
    const errors = checkPlan(brief.menu, format, styleId, plan, brief.menuUrl);
    if (errors.length) return { errors, issues: [] };
    const built = Scene.safeParse(buildScene({ menu: brief.menu, format, style, plan, qrUrl: brief.menuUrl, overrides }));
    if (!built.success) return { errors: built.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`), issues: [] };
    // Every check runs in the fitter's own page: opening a second page costs more than the checks.
    const fit = await fitScene(browser, { menu: brief.menu, scene: built.data, style });
    return { errors: [], scene: applySceneOps(built.data, fit.ops), fit, issues: fit.issues };
  };

  let best: (Evaluated & { plan: LayoutPlan; source: "model" | "rules" }) | undefined;
  const consider = (plan: LayoutPlan, source: "model" | "rules", result: Evaluated) => {
    attempts.push({ source, plan, errors: result.errors, issues: result.issues });
    if (!result.scene) return;
    if (!best || severity(result.issues) < severity(best.issues)) best = { ...result, plan, source };
  };
  const done = (usedFallback: boolean): PlanResult => {
    // The model's first answer counts; a request that failed in transport (an overloaded model, a
    // timeout) has no plan, was retried, and says nothing about the planning.
    const first = attempts.find((a) => a.source === "model" && !a.transport);
    return {
      format,
      style: styleId,
      scene: best?.scene,
      plan: best?.plan,
      fit: best?.fit,
      issues: best?.issues ?? [],
      attempts,
      firstPassValid: Boolean(first?.plan && first.errors.length === 0),
      firstPassClean: Boolean(first?.plan && first.errors.length === 0 && layoutIssues(first.issues).length === 0),
      usedFallback,
      usage,
    };
  };

  if (args.model) {
    const request = planRequest(brief, format, styleId);
    let user = request;
    for (let attempt = 0; attempt < retries; attempt++) {
      let plan: LayoutPlan;
      try {
        const result = await args.model.generate({ task: "plan", system: PLAN_SYSTEM, user, schema: LayoutPlan, effort: "medium" });
        plan = fixed(result.output);
        usage.push(result.usage);
      } catch (err) {
        if (isFatalModelError(err)) throw err;
        // An answer that could not be used is the model's; anything else never reached it.
        const answered = err instanceof ModelError || (err as Error).name === "ZodError";
        attempts.push({ source: "model", errors: [(err as Error).message], issues: [], ...(answered ? {} : { transport: true }) });
        continue;
      }
      const result = await evaluate(plan);
      consider(plan, "model", result);
      const problems = [...result.errors, ...describeIssues(result.issues.filter((i) => LAYOUT_PROBLEMS.has(i.kind)), result.scene)];
      if (result.scene && layoutIssues(result.issues).length === 0) return done(false);
      user = `${request}

Your previous plan, below, had these problems. Choose again.
${problems.map((p) => `- ${p}`).join("\n")}

<previous_plan>
${JSON.stringify(plan)}
</previous_plan>`;
    }
  }

  // Rule-based ladder: the default plan, then lighter variants, until one fits.
  const seen = new Set<string>();
  for (const proposed of fallbackPlans(brief, format, styleId, args.composition)) {
    const plan = fixed(proposed);
    // With the page count fixed, the paged variants repeat the ones before them.
    const key = JSON.stringify({ ...plan, rationale: "" });
    if (seen.has(key)) continue;
    seen.add(key);
    const result = await evaluate(plan);
    consider(plan, "rules", result);
    if (result.scene && result.issues.filter((i) => LAYOUT_PROBLEMS.has(i.kind)).length === 0) break;
  }
  return done(true);
}

/** The planner's view of the content: counts and widths, not the dishes themselves. */
export function planRequest(brief: Brief, format: FormatId, style: StyleId): string {
  const spec = FORMATS[format];
  const sections = summarizeSections(brief.menu);
  return `Plan this format.

${JSON.stringify(
  {
    format: { id: format, name: spec.name, role: spec.role, maxColumns: spec.maxColumns, maxPages: spec.maxPages },
    style,
    kind: kindOf(brief.menu).name,
    compositions: compositionsFor(format, style, kindOf(brief.menu).layout),
    photoSizes: HERO_SIZES,
    ...(kindOf(brief.menu).layout === "poster"
      ? {
          // Lengths, not words: the planner sizes the layout, it does not write it.
          blocks: brief.menu.blockOrder.map((id) => {
            const b = brief.menu.blocks[id]!;
            const strings = blockStrings(b);
            return { type: b.type === "text" ? b.role : b.type, chars: strings.join(" ").length, ...(strings.length > 1 ? { parts: strings.length } : {}) };
          }),
        }
      : {}),
    menu: {
      title: brief.menu.title,
      hasSubtitle: Boolean(brief.menu.subtitle),
      notes: brief.menu.notes.length,
      dishes: sections.reduce((n, s) => n + s.dishes, 0),
      sections: sections.map((s) => ({
        id: s.id,
        name: s.name,
        dishes: s.dishes,
        lines: s.lines,
        widestLineChars: s.widestLine,
        priceVariants: s.hasVariants,
        descriptions: s.hasDescriptions,
      })),
    },
    menuUrl: Boolean(brief.menuUrl),
    tone: brief.tone,
  },
  null,
  2,
)}`;
}

/** Turns measured issues into plain feedback the planner can act on, naming sections rather than node ids. */
export function describeIssues(issues: Issue[], scene?: Scene): string[] {
  const sectionsOf = (nodeId?: string): string => {
    if (!nodeId || !scene) return nodeId ?? "the page";
    const node = scene.nodes[nodeId];
    if (node?.type === "group") return `the column with ${node.children.map((c) => c.replace(/^list-/, "")).join(", ")}`;
    if (node?.type === "item-list") return `section ${node.bind.split("/").pop()}`;
    return nodeId;
  };
  const lines = new Map<string, string>();
  for (const issue of issues) {
    const where = sectionsOf(issue.nodeId);
    if (issue.kind === "overflow") lines.set(`o:${where}`, `${where} does not fit its space even after shrinking the type: ${issue.detail}`);
    else if (issue.kind === "price-wrapped") lines.set(`p:${where}`, `prices drop below dish names in ${where}: its column is too narrow`);
    else if (issue.kind === "qr-too-small") lines.set("qr", "the QR code has too little room to print at a scannable size");
    else if (issue.kind === "unsafe-area") lines.set(`u:${where}`, `${where} sits under the platform's own controls: keep it clear of the top and bottom of the screen`);
    else if (issue.kind === "low-contrast") lines.set(`c:${where}`, `${where} is hard to read against what is behind it: move it off the photo or choose a smaller photo`);
    else lines.set(`${issue.kind}:${where}`, `${issue.kind} in ${where}: ${issue.detail}`);
  }
  return [...lines.values()];
}

function severity(issues: Issue[]): number {
  return issues.reduce((n, i) => n + (LAYOUT_PROBLEMS.has(i.kind) ? 10 : 1), 0);
}

function* fallbackPlans(brief: Brief, format: FormatId, style: StyleId, composition?: CompositionId): Generator<LayoutPlan> {
  const menu = brief.menu;
  const base = defaultPlan(menu, format, style, { qrUrl: brief.menuUrl, ...(composition ? { composition } : {}) });
  yield base;
  if (kindOf(menu).layout === "poster") {
    // Less to place: a smaller photo, then no photo, then no list, then no QR code.
    if (base.hero !== "small" && base.composition === "poster-photo") yield { ...base, hero: "small" };
    yield { ...base, composition: "poster-type", hero: "none" };
    // Before anything is left out: the same content across more pages, a carousel or both sides.
    const max = FORMATS[format].maxPages;
    if (max > 1) {
      const typeOnly: LayoutPlan = { ...base, composition: "poster-type", hero: "none" };
      const comp = COMPOSITIONS[base.composition];
      const ctx = { menu, format: FORMATS[format], style: getStyle(style), plan: base, qrUrl: brief.menuUrl };
      const start = Math.max(2, comp.poster ? pagesNeeded(ctx, comp.poster, max) : 2);
      for (let n = start; n <= Math.min(max, start + 2); n++) {
        yield { ...base, pages: n };
        if (base.composition !== "poster-type") yield { ...typeOnly, pages: n };
      }
    }
    if (base.columns.length) yield { ...base, composition: "poster-type", hero: "none", columns: [] };
    if (base.qr) yield { ...base, composition: "poster-type", hero: "none", columns: [], qr: false };
    return;
  }
  const comp = COMPOSITIONS[base.composition];
  const smaller = HERO_SIZES.slice(0, HERO_SIZES.indexOf(base.hero)).reverse().filter((h) => comp.heroes.includes(h));
  for (const hero of smaller) yield { ...base, hero };
  const spec = FORMATS[format];
  const all = summarizeSections(menu).filter((s) => s.dishes > 0);
  if (spec.role === "full-menu") {
    const textOnly = compositionsFor(format, style).includes("text-only");
    for (let k = base.columns.length + 1; k <= spec.maxColumns; k++) yield { ...base, columns: balanceColumns(all, k), hero: comp.heroes.includes("none") ? "none" : base.hero };
    if (textOnly) for (let k = 2; k <= spec.maxColumns; k++) yield { ...base, composition: "text-only", hero: "none", columns: balanceColumns(all, k) };
    // Then both sides, or more pages: the whole menu, never a section left out.
    if (spec.maxPages > 1) {
      const paged = comp.id === "offset-hero" ? { ...base, composition: "masthead-columns" as const, hero: "small" as const } : base;
      const ctx = { menu, format: spec, style: getStyle(style), plan: paged, qrUrl: brief.menuUrl };
      const start = Math.max(2, listPagesNeeded(ctx, COMPOSITIONS[paged.composition], spec.maxPages));
      // Wide lines (price variants) may need fewer, wider columns on each page.
      const widest = Math.min(paged.columns.length, spec.maxColumns);
      for (let n = start; n <= Math.min(spec.maxPages, start + 1); n++) {
        for (let k = widest; k >= Math.max(1, widest - 1); k--) {
          const columns = balanceColumns(all, k);
          yield { ...paged, columns, pages: n };
          if (textOnly) yield { ...paged, composition: "text-only", hero: "none", columns, pages: n };
        }
      }
    }
  } else {
    let picked = promoSections(all, format);
    while (picked.length > 1) {
      picked = picked.slice(0, -1);
      yield { ...base, hero: smaller.at(-1) ?? base.hero, columns: balanceColumns(picked, Math.min(base.columns.length, picked.length)) };
    }
    if (comp.heroes.includes("none")) yield { ...base, hero: "none", columns: balanceColumns(picked, 1) };
  }
}
