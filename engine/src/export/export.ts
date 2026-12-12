import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { embeddedFontCss } from "../fonts/embed";
import { deepChecks } from "./checks";
import { renderScene, type RenderInput, type RenderOptions } from "../renderer";

export type IssueKind =
  | "overflow"
  | "off-page"
  | "overlap"
  | "missing-price"
  | "empty-binding"
  | "small-type"
  | "font-not-loaded"
  | "qr-too-small"
  | "price-wrapped"
  | "outside-margin"
  | "unsafe-area"
  | "missing-glyph"
  | "low-resolution"
  | "low-contrast"
  | "unknown-number"
  | "chart-misdrawn"
  | "dropped-content"
  | "repeated-content";

export interface Issue {
  kind: IssueKind;
  nodeId?: string;
  itemId?: string;
  detail: string;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The render cache entry for one scene version: measured boxes plus what the checks found. */
export interface RenderReport {
  sceneId: string;
  menuId: string;
  styleId: string;
  /** Hash of the scene and menu as rendered; the cache key. */
  renderKey: string;
  unit: "mm" | "px";
  measured: Record<string, Box>;
  issues: Issue[];
  /** How much of the menu's columns the dishes fill, 0 to 1: the tallest column's content over its height. */
  fill?: number;
}

export type ExportFormat = "html" | "pdf" | "png";

export interface ExportOptions extends Pick<RenderOptions, "resolveAsset"> {
  outDir: string;
  basename: string;
  formats?: ExportFormat[];
}

export interface ExportResult {
  report: RenderReport;
  /** png is the first page's; pngPages lists every page's, in order, for a page sequence. */
  files: Partial<Record<ExportFormat | "report", string>> & { pngPages?: string[] };
}

const MM_TO_PX = 96 / 25.4;

/**
 * Launches Chromium. Uses Playwright's bundled build when it is installed,
 * otherwise the system Chrome (or the channel named in MENU_STUDIO_BROWSER_CHANNEL).
 */
export async function launchBrowser(): Promise<Browser> {
  const channel = process.env.MENU_STUDIO_BROWSER_CHANNEL;
  if (channel) return chromium.launch({ channel });
  try {
    return await chromium.launch();
  } catch {
    return chromium.launch({ channel: "chrome" });
  }
}

export async function withBrowser<T>(fn: (browser: Browser) => Promise<T>): Promise<T> {
  const browser = await launchBrowser();
  try {
    return await fn(browser);
  } finally {
    await browser.close();
  }
}

export function renderKey(input: RenderInput): string {
  const { history: _s, ...scene } = input.scene;
  const { history: _m, ...menu } = input.menu;
  return createHash("sha256").update(JSON.stringify({ scene, menu, style: input.style.id })).digest("hex").slice(0, 16);
}

export interface ScenePage {
  page: Page;
  html: string;
  /**
   * Runs the checks in the page as it stands now. `full` adds the slower ones (missing glyphs,
   * print resolution, contrast against a screenshot) for a finished scene; search loops leave it off.
   */
  measure(options?: { full?: boolean }): Promise<{ boxes: Record<string, Box>; issues: Issue[]; fill?: number }>;
  /** A page (the first by default) as a PNG for a vision model, no larger than `maxEdge` pixels on its long side. */
  image(maxEdge?: number, pageIndex?: number): Promise<{ mediaType: "image/png"; data: string; width: number; height: number }>;
  close(): Promise<void>;
}

/** Loads a rendered scene into a page with its fonts ready, for measuring, fitting and exporting. */
export async function openScenePage(browser: Browser, input: RenderInput, options: Pick<RenderOptions, "resolveAsset"> = {}): Promise<ScenePage> {
  const { canvas } = input.scene;
  const { history: _h, ...content } = input.menu;
  const html = renderScene(input, { fontCss: embeddedFontCss(input.style, JSON.stringify(content)), resolveAsset: options.resolveAsset });
  const scale = canvas.unit === "mm" ? MM_TO_PX : 1;
  const viewport = { width: Math.ceil(canvas.w * scale), height: Math.ceil(canvas.h * scale) };
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  try {
    const page = await context.newPage();
    await page.setContent(html, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    // Bundlers that keep function names (tsx, vitest) wrap functions in __name();
    // functions serialised into the page need a no-op version.
    await page.evaluate("globalThis.__name = globalThis.__name || ((fn) => fn)");
    const families = [...new Set([input.style.fonts.display.family, input.style.fonts.body.family])];
    const args = { unitScale: scale, checkPrintSize: canvas.unit === "mm", families, margin: canvas.grid.margin, safe: canvas.safe ?? null, numbers: contentNumbers(input.menu) };
    return {
      page,
      html,
      measure: async (opts = {}) => {
        const result = await page.evaluate(measureInPage, args);
        const issues = [...(result.issues as Issue[]), ...coverageIssues(input.menu, input.scene)];
        if (opts.full) issues.push(...(await deepChecks(page, { unitScale: scale, unit: canvas.unit, canvasW: canvas.w })));
        return { boxes: result.boxes, issues, ...(result.fill === undefined ? {} : { fill: result.fill }) };
      },
      image: async (maxEdge = 1568, pageIndex = 0) => {
        const shot = await page.locator(".ms-page").nth(pageIndex).screenshot({ scale: "css", animations: "disabled" });
        // Scaled in the page's own canvas: no image library needed on the server.
        return page.evaluate(
          async ({ png, maxEdge }) => {
            const img = new Image();
            img.src = `data:image/png;base64,${png}`;
            await img.decode();
            const k = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
            if (k === 1) return { mediaType: "image/png" as const, data: png, width: img.naturalWidth, height: img.naturalHeight };
            const c = document.createElement("canvas");
            c.width = Math.round(img.naturalWidth * k);
            c.height = Math.round(img.naturalHeight * k);
            const ctx = c.getContext("2d")!;
            ctx.imageSmoothingQuality = "high";
            ctx.drawImage(img, 0, 0, c.width, c.height);
            return { mediaType: "image/png" as const, data: c.toDataURL("image/png").split(",")[1]!, width: c.width, height: c.height };
          },
          { png: shot.toString("base64"), maxEdge },
        );
      },
      close: () => context.close(),
    };
  } catch (err) {
    await context.close();
    throw err;
  }
}

export async function exportScene(browser: Browser, input: RenderInput, options: ExportOptions): Promise<ExportResult> {
  const formats = options.formats ?? ["html", "pdf", "png"];
  const { canvas } = input.scene;
  const { page, html, measure, close } = await openScenePage(browser, input, options);
  try {
    const measured = await measure({ full: true });

    await mkdir(options.outDir, { recursive: true });
    const base = join(options.outDir, options.basename);
    const files: ExportResult["files"] = {};
    if (formats.includes("html")) {
      files.html = `${base}.html`;
      await writeFile(files.html, html);
    }
    if (formats.includes("png")) {
      const pages = input.scene.pages;
      files.pngPages = [];
      for (let i = 0; i < pages; i++) {
        const path = pages > 1 ? `${base}-${i + 1}.png` : `${base}.png`;
        await page.locator(".ms-page").nth(i).screenshot({ path });
        files.pngPages.push(path);
      }
      files.png = files.pngPages[0];
    }
    if (formats.includes("pdf")) {
      files.pdf = `${base}.pdf`;
      await page.pdf({ path: files.pdf, preferCSSPageSize: true, printBackground: true });
    }

    const report: RenderReport = {
      sceneId: input.scene.id,
      menuId: input.menu.id,
      styleId: input.style.id,
      renderKey: renderKey(input),
      unit: canvas.unit,
      measured: measured.boxes,
      issues: measured.issues,
      ...(measured.fill === undefined ? {} : { fill: measured.fill }),
    };
    files.report = `${base}.report.json`;
    await writeFile(files.report, JSON.stringify(report, null, 2));
    return { report, files };
  } finally {
    await close();
  }
}

/**
 * Nothing the owner wrote is dropped or printed twice: every block is placed, and a figure split
 * across pages shows each of its rows or items exactly once. Checked from the scene, not the page.
 */
export function coverageIssues(menu: RenderInput["menu"], scene: RenderInput["scene"]): Issue[] {
  const issues: Issue[] = [];
  const shown = new Map<string, { nodeId: string; range?: [number, number] }[]>();
  for (const [nodeId, node] of Object.entries(scene.nodes)) {
    if (!("bind" in node)) continue;
    const m = /^(?:content|menu):\/blocks\/([^/]+)/.exec(node.bind);
    if (!m) continue;
    const list = shown.get(m[1]!) ?? [];
    list.push({ nodeId, ...("range" in node && node.range ? { range: node.range } : {}) });
    shown.set(m[1]!, list);
  }
  for (const id of menu.blockOrder) {
    const block = menu.blocks[id];
    if (!block) continue;
    const placed = shown.get(id) ?? [];
    if (placed.length === 0) {
      issues.push({ kind: "dropped-content", detail: `"${blockLabel(block)}" is not on any page` });
      continue;
    }
    const n = block.type === "chart" || block.type === "table" ? block.rows.length : block.type === "steps" ? block.items.length : 1;
    const count = Array.from({ length: n }, () => 0);
    for (const p of placed) for (let i = p.range?.[0] ?? 0; i < Math.min(n, p.range?.[1] ?? n); i++) count[i]! += 1;
    const missing = count.flatMap((c, i) => (c === 0 ? [i + 1] : []));
    const twice = count.flatMap((c, i) => (c > 1 ? [i + 1] : []));
    const what = block.type === "steps" ? "step" : "row";
    if (missing.length) issues.push({ kind: "dropped-content", nodeId: placed[0]!.nodeId, detail: `${what === "step" ? "Steps" : "Rows"} ${missing.join(", ")} of "${blockLabel(block)}" are on no page` });
    if (twice.length) issues.push({ kind: "repeated-content", nodeId: placed[0]!.nodeId, detail: `${what === "step" ? "Steps" : "Rows"} ${twice.join(", ")} of "${blockLabel(block)}" print more than once` });
  }
  // Dishes: a page sequence shows the whole menu, each available dish once. A single page may show a
  // selection of sections (a promo), but never a dish twice.
  const lists = new Map<string, { nodeId: string; range?: [number, number] }[]>();
  for (const [nodeId, node] of Object.entries(scene.nodes)) {
    if (node.type !== "item-list") continue;
    const id = node.bind.replace(/^(content|menu):\/sections\//, "");
    lists.set(id, [...(lists.get(id) ?? []), { nodeId, ...(node.range ? { range: node.range } : {}) }]);
  }
  for (const id of menu.sectionOrder) {
    const section = menu.sections[id];
    if (!section) continue;
    const n = section.order.filter((itemId) => menu.items[itemId]?.available).length;
    const placed = lists.get(id) ?? [];
    if (n === 0 || (placed.length === 0 && scene.pages === 1)) continue;
    const name = section.untitled ? "the dishes with no heading" : `"${section.name}"`;
    if (placed.length === 0) {
      issues.push({ kind: "dropped-content", detail: `${name[0]!.toUpperCase()}${name.slice(1)} is on no page` });
      continue;
    }
    const count = Array.from({ length: n }, () => 0);
    for (const q of placed) for (let i = q.range?.[0] ?? 0; i < Math.min(n, q.range?.[1] ?? n); i++) count[i]! += 1;
    const missing = count.filter((c) => c === 0).length;
    const twice = count.filter((c) => c > 1).length;
    if (missing) issues.push({ kind: "dropped-content", nodeId: placed[0]!.nodeId, detail: `${missing} dish(es) in ${name} are on no page` });
    if (twice) issues.push({ kind: "repeated-content", nodeId: placed[0]!.nodeId, detail: `${twice} dish(es) in ${name} print more than once` });
  }
  return issues;
}

function blockLabel(block: RenderInput["menu"]["blocks"][string]): string {
  const text = ("text" in block && block.text) || ("value" in block && block.value) || block.type;
  return String(text).length > 40 ? `${String(text).slice(0, 39)}…` : String(text);
}

/** "1,20,000" → "120000", "12.50" → "12.5": one spelling per number, however it is grouped or padded. */
export function normalizeNumber(token: string): string {
  return String(Number(token.replace(/,/g, "")));
}

/** Every number the content document holds, in its written strings and its numeric fields. */
export function contentNumbers(doc: unknown): string[] {
  const found = new Set<string>();
  const walk = (v: unknown) => {
    if (typeof v === "number") found.add(normalizeNumber(String(v)));
    else if (typeof v === "string") for (const m of v.matchAll(/\d+(?:[.,]\d+)*/g)) found.add(normalizeNumber(m[0]));
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) if (k !== "history" && k !== "id") walk(x);
  };
  walk(doc);
  return [...found];
}

/** Runs inside the page. Must not reference anything outside its own body. */
function measureInPage(args: {
  unitScale: number;
  checkPrintSize: boolean;
  families: string[];
  margin: number;
  safe: { top: number; right: number; bottom: number; left: number } | null;
  /** The numbers the content holds, normalised: any other number printed on the page was made up. */
  numbers: string[];
}) {
  const { unitScale, checkPrintSize, families } = args;
  const round = (v: number) => Math.round(v * 100) / 100;
  const boxes: Record<string, { x: number; y: number; w: number; h: number }> = {};
  const issues: { kind: string; nodeId?: string; itemId?: string; detail: string }[] = [];
  const allNodes = Array.from(document.querySelectorAll<HTMLElement>("[data-node-id]"));
  const tol = 0.5;

  // Each page of a sequence is checked on its own, in view, against its own edges.
  for (const pageEl of Array.from(document.querySelectorAll<HTMLElement>(".ms-page"))) {
  pageEl.scrollIntoView({ block: "start", inline: "start" });
  const pageRect = pageEl.getBoundingClientRect();
  const nodes = Array.from(pageEl.querySelectorAll<HTMLElement>("[data-node-id]"));

  for (const el of nodes) {
    const id = el.dataset.nodeId!;
    const r = el.getBoundingClientRect();
    boxes[id] = {
      x: round((r.left - pageRect.left) / unitScale),
      y: round((r.top - pageRect.top) / unitScale),
      w: round(r.width / unitScale),
      h: round(r.height / unitScale),
    };
    // Compare the laid-out content (line boxes, not glyph boxes) with the space it was given.
    const inner = el.querySelector<HTMLElement>(":scope > .ms-inner");
    if (inner) {
      const needH = inner.getBoundingClientRect().height;
      const needW = Math.max(inner.scrollWidth, inner.getBoundingClientRect().width);
      if (needH > el.clientHeight + 0.5 || needW > el.clientWidth + 0.5) {
        issues.push({
          kind: "overflow",
          nodeId: id,
          detail: `Content needs ${round(needW / unitScale)} × ${round(needH / unitScale)} but has ${round(el.clientWidth / unitScale)} × ${round(el.clientHeight / unitScale)} (w × h)`,
        });
      }
    }
    if (r.left < pageRect.left - tol || r.top < pageRect.top - tol || r.right > pageRect.right + tol || r.bottom > pageRect.bottom + tol) {
      issues.push({ kind: "off-page", nodeId: id, detail: "Part of this element is outside the page" });
    }
    if (el.dataset.issue === "empty-binding") {
      issues.push({ kind: "empty-binding", nodeId: id, detail: "The bound menu field is empty or missing" });
    }
    // Only dishes this node renders itself: a group holds lists, and each list reports its own dishes.
    for (const item of Array.from(el.querySelectorAll<HTMLElement>('[data-issue="missing-price"]')).filter((i) => i.parentElement?.closest("[data-node-id]") === el)) {
      issues.push({ kind: "missing-price", nodeId: id, itemId: item.dataset.itemId, detail: "This dish has no price" });
    }
    // Leader and ruled lists keep a price on its dish's line; stacked lists put it below on purpose.
    if (el.matches(".ms-item-list:not(.ms-list--stacked)")) {
      for (const item of Array.from(el.querySelectorAll<HTMLElement>(":scope > .ms-inner .ms-item"))) {
        const name = item.querySelector(".ms-item-name")?.getBoundingClientRect();
        const price = item.querySelector(".ms-item-price")?.getBoundingClientRect();
        if (name && price && price.top >= name.bottom - 1) {
          issues.push({ kind: "price-wrapped", nodeId: id, itemId: item.dataset.itemId, detail: "The price dropped below the dish name; the column is too narrow" });
        }
      }
    }
  }

  // Text, lists and QR codes must not sit on top of each other.
  const solid = nodes.filter((el) => el.dataset.placement && /ms-(text|item-list|qr|stat|chart|steps|table)\b/.test(el.className) && !el.parentElement?.closest("[data-node-id]"));
  for (let i = 0; i < solid.length; i++) {
    for (let j = i + 1; j < solid.length; j++) {
      const a = solid[i]!.getBoundingClientRect();
      const b = solid[j]!.getBoundingClientRect();
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w > 1 && h > 1) {
        issues.push({ kind: "overlap", nodeId: solid[i]!.dataset.nodeId, detail: `Overlaps "${solid[j]!.dataset.nodeId}"` });
      }
    }
  }

  // A photo or shape may sit behind text by design, but one stacked on top hides it: an owner
  // dragging the hero over the dishes must be told. Text is anything readable, nested lists included.
  const covers = nodes.filter((el) => /ms-(image|shape)\b/.test(el.className) && !el.parentElement?.closest("[data-node-id]"));
  const readable = nodes.filter((el) => /ms-(text|item-list|qr|stat|chart|steps|table)\b/.test(el.className));
  for (const cover of covers) {
    const a = cover.getBoundingClientRect();
    for (const text of readable) {
      if (cover.contains(text)) continue;
      const b = (text.querySelector(":scope > .ms-inner, :scope > .ms-items") ?? text).getBoundingClientRect();
      const left = Math.max(a.left, b.left);
      const top = Math.max(a.top, b.top);
      const w = Math.min(a.right, b.right) - left;
      const h = Math.min(a.bottom, b.bottom) - top;
      if (w <= 1 || h <= 1) continue;
      const onTop = document.elementFromPoint(left + w / 2, top + h / 2);
      if (onTop && cover.contains(onTop)) {
        issues.push({ kind: "overlap", nodeId: cover.dataset.nodeId, detail: `Covers "${text.dataset.nodeId}"` });
      }
    }
  }

  // Content stays inside the page margins, and clear of edges a platform covers with its UI.
  // Photos, shapes and dividers may bleed; text, lists and QR codes may not.
  const m = args.margin * unitScale;
  for (const el of solid) {
    const id = el.dataset.nodeId;
    const content = el.querySelector<HTMLElement>(":scope > .ms-inner") ?? el;
    const r = content.getBoundingClientRect();
    const tolM = 0.5 * unitScale;
    if (r.left < pageRect.left + m - tolM || r.right > pageRect.right - m + tolM || r.top < pageRect.top + m - tolM || r.bottom > pageRect.bottom - m + tolM) {
      issues.push({ kind: "outside-margin", nodeId: id, detail: `Content runs into the ${args.margin} ${checkPrintSize ? "mm" : "px"} page margin` });
    }
    const s = args.safe;
    if (s) {
      const hit = [
        s.top > 0 && r.top < pageRect.top + s.top * unitScale - tolM ? "top" : "",
        s.bottom > 0 && r.bottom > pageRect.bottom - s.bottom * unitScale + tolM ? "bottom" : "",
        s.left > 0 && r.left < pageRect.left + s.left * unitScale - tolM ? "left" : "",
        s.right > 0 && r.right > pageRect.right - s.right * unitScale + tolM ? "right" : "",
      ].filter(Boolean);
      if (hit.length) issues.push({ kind: "unsafe-area", nodeId: id, detail: `Sits under the platform's own controls at the ${hit.join(" and ")} of the screen` });
    }
  }

  if (checkPrintSize) {
    // Printed codes under about 20 mm do not scan reliably from a table's distance.
    for (const svg of Array.from(document.querySelectorAll<SVGElement>(".ms-qr-code"))) {
      const side = Math.min(svg.getBoundingClientRect().width, svg.getBoundingClientRect().height) / unitScale;
      if (side < 19.95) {
        const owner = svg.closest<HTMLElement>("[data-node-id]")?.dataset.nodeId;
        issues.push({ kind: "qr-too-small", nodeId: owner, detail: `QR code prints at ${round(side)} mm; it needs at least 20 mm to scan reliably` });
      }
    }
    const walker = document.createTreeWalker(pageEl, NodeFilter.SHOW_TEXT);
    const flagged = new Set<string>();
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      if (!t.textContent?.trim()) continue;
      const parent = t.parentElement!;
      const pt = parseFloat(getComputedStyle(parent).fontSize) * 0.75;
      const owner = parent.closest<HTMLElement>("[data-node-id]")?.dataset.nodeId ?? "page";
      if (pt < 7.95 && !flagged.has(owner)) {
        flagged.add(owner);
        issues.push({ kind: "small-type", nodeId: owner, detail: `Text at ${Math.round(pt * 10) / 10} pt is under the 8 pt print minimum` });
      }
    }
  }
  }
  window.scrollTo(0, 0);

  // Every number printed comes from the content: the renderer formats numbers but never makes one up.
  // Step numbers are drawn by CSS counters, which are not text, so they are not counted.
  const allowed = new Set(args.numbers);
  const unknown = new Map<string, Set<string>>();
  const textWalker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let t = textWalker.nextNode(); t; t = textWalker.nextNode()) {
    const parent = t.parentElement;
    if (!parent || parent.closest("svg, [aria-hidden='true']")) continue;
    for (const m of (t.textContent ?? "").matchAll(/\d+(?:[.,]\d+)*/g)) {
      const n = String(Number(m[0].replace(/,/g, "")));
      if (allowed.has(n)) continue;
      const owner = parent.closest<HTMLElement>("[data-node-id]")?.dataset.nodeId ?? "page";
      if (!unknown.has(owner)) unknown.set(owner, new Set());
      unknown.get(owner)!.add(m[0]);
    }
  }
  for (const [owner, found] of unknown) {
    issues.push({ kind: "unknown-number", nodeId: owner, detail: `Prints ${[...found].map((n) => `"${n}"`).join(", ")}, which the content does not have` });
  }

  // A bar's length is its value's share of the largest, from a shared zero baseline: every bar of a
  // chart, on every page it runs across, is drawn to one scale (its length over its value).
  const charts = new Map<string, { owner?: string; widths: number[]; values: number[]; lefts: number[] }>();
  for (const chart of Array.from(document.querySelectorAll<HTMLElement>(".ms-chart"))) {
    const bars = Array.from(chart.querySelectorAll<HTMLElement>(".ms-bar"));
    const key = chart.querySelector<HTMLElement>(".ms-bars")?.dataset.block ?? chart.dataset.nodeId ?? "";
    const entry = charts.get(key) ?? { owner: chart.dataset.nodeId, widths: [], values: [], lefts: [] };
    const page = chart.closest(".ms-page")!.getBoundingClientRect();
    for (const b of bars) {
      const r = b.getBoundingClientRect();
      entry.widths.push(r.width);
      entry.values.push(Number(b.dataset.value));
      entry.lefts.push(r.left - page.left);
    }
    charts.set(key, entry);
  }
  for (const { owner, widths, values, lefts } of charts.values()) {
    const problems: string[] = [];
    if (lefts.some((l) => Math.abs(l - lefts[0]!) > 0.5)) problems.push("the bars do not start from one baseline");
    const maxV = Math.max(...values);
    const iMax = values.indexOf(maxV);
    const maxW = widths[iMax] ?? 0;
    if (maxV > 0 && maxW >= 1) {
      values.forEach((v, i) => {
        const expected = (v / maxV) * maxW;
        if (Math.abs(widths[i]! - expected) > Math.max(1, maxW * 0.01)) problems.push(`bar ${i + 1} is ${round((widths[i]! / maxW) * 100)}% of the longest, not ${round((v / maxV) * 100)}%`);
      });
    }
    if (maxW < 1 && maxV > 0) problems.push("the bars have no length");
    if (problems.length) issues.push({ kind: "chart-misdrawn", nodeId: owner, detail: problems.join("; ") });
  }

  // Only the faces text is set in: a page that uses Inter at 500 and 600 never loads its 400.
  const faces = new Map<string, string>();
  for (const el of Array.from(document.querySelectorAll<HTMLElement>("[data-node-id], [data-node-id] *"))) {
    if (!Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim())) continue;
    const cs = getComputedStyle(el);
    const family = cs.fontFamily.split(",")[0]!.trim().replace(/^["']|["']$/g, "");
    if (families.includes(family)) faces.set(`${cs.fontStyle} ${cs.fontWeight} 16px "${family}"`, family);
  }
  const failed = new Set<string>();
  for (const [face, family] of faces) if (!document.fonts.check(face)) failed.add(family);
  for (const family of failed) issues.push({ kind: "font-not-loaded", detail: `Font "${family}" did not load` });

  // Fill: placed lists and the column groups holding them, content height over the height given.
  let fill: number | undefined;
  for (const el of allNodes) {
    if (el.parentElement?.closest("[data-node-id]")) continue;
    if (!el.matches(".ms-item-list, .ms-group") || !el.querySelector(".ms-item-list, .ms-items")) continue;
    const inner = el.querySelector<HTMLElement>(":scope > .ms-inner");
    if (!inner || el.clientHeight <= 0) continue;
    fill = Math.max(fill ?? 0, round(inner.getBoundingClientRect().height / el.clientHeight));
  }
  return { boxes, issues, fill };
}
