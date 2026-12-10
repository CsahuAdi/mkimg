import type { Page } from "playwright";

/**
 * Checks that need more than box geometry: they run once on a finished scene (the fitter's last
 * measure, and every export), not inside the fitter's search loops.
 */
export interface DeepIssue {
  kind: "missing-glyph" | "low-resolution" | "low-contrast";
  nodeId?: string;
  detail: string;
}

export interface DeepCheckArgs {
  /** CSS px per canvas unit. */
  unitScale: number;
  unit: "mm" | "px";
  /** Canvas width, for judging social text at the size a phone shows it. */
  canvasW: number;
}

export async function deepChecks(page: Page, args: DeepCheckArgs): Promise<DeepIssue[]> {
  const missing = await glyphs(page);
  const resolution = args.unit === "mm" ? ((await page.evaluate(resolutionInPage, args.unitScale)) as DeepIssue[]) : [];
  return [...missing, ...resolution, ...(await contrast(page, args))];
}

/**
 * Which fonts really drew each text element, from Chromium's own layout (CDP): a font that is not
 * one of the page's embedded web fonts means the style's fonts lack a character, and a system font
 * stood in. For each such element, probing its characters one at a time names the missing ones.
 */
async function glyphs(page: Page): Promise<DeepIssue[]> {
  const targets = await page.evaluate(() => {
    const found: { nodeId: string; text: string }[] = [];
    let n = 0;
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(".ms-page *"))) {
      if (el.closest(".ms-placeholder") || el.closest("svg")) continue;
      const own = Array.from(el.childNodes).filter((c) => c.nodeType === Node.TEXT_NODE).map((c) => c.textContent ?? "").join("");
      if (!own.trim()) continue;
      el.setAttribute("data-ms-glyph", String(n++));
      found.push({ nodeId: el.closest<HTMLElement>("[data-node-id]")?.dataset.nodeId ?? "page", text: own });
    }
    return found;
  });
  if (targets.length === 0) return [];
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const fontsOf = async (nodeId: number) => (await cdp.send("CSS.getPlatformFontsForNode", { nodeId })).fonts;
    const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
    // One lookup for every element, then their fonts in parallel: a menu has a hundred or more.
    const nodeIds = await Promise.all(targets.map((_, i) => cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: `[data-ms-glyph="${i}"]` }).then((r) => r.nodeId)));
    const fonts = await Promise.all(nodeIds.map((id) => (id ? fontsOf(id) : Promise.resolve([]))));
    const byNode = new Map<string, { system: Set<string>; chars: Set<string> }>();
    for (let i = 0; i < targets.length; i++) {
      const system = fonts[i]!.filter((f) => !f.isCustomFont && f.glyphCount > 0);
      if (system.length === 0) continue;
      const t = targets[i]!;
      const entry = byNode.get(t.nodeId) ?? { system: new Set<string>(), chars: new Set<string>() };
      for (const f of system) entry.system.add(f.familyName);
      // Probe each character in the same element, to say which ones are missing.
      for (const ch of new Set(Array.from(t.text.normalize("NFC")))) {
        if (/\s/u.test(ch)) continue;
        await page.evaluate(
          ({ i, ch }) => {
            const el = document.querySelector(`[data-ms-glyph="${i}"]`)!;
            const probe = document.createElement("span");
            probe.setAttribute("data-ms-probe", "");
            probe.textContent = ch;
            el.append(probe);
          },
          { i, ch },
        );
        const { root: doc } = await cdp.send("DOM.getDocument", { depth: 0 });
        const { nodeId: probeId } = await cdp.send("DOM.querySelector", { nodeId: doc.nodeId, selector: "[data-ms-probe]" });
        const probeFonts = probeId ? await fontsOf(probeId) : [];
        await page.evaluate(() => document.querySelector("[data-ms-probe]")?.remove());
        if (probeFonts.some((f) => !f.isCustomFont && f.glyphCount > 0)) entry.chars.add(ch);
      }
      byNode.set(t.nodeId, entry);
    }
    return [...byNode].map(([nodeId, { system, chars }]) => {
      const list = [...chars].slice(0, 12).join(" ");
      return {
        kind: "missing-glyph" as const,
        nodeId,
        detail: `The style's fonts have no glyph for ${list || "some characters"}${chars.size > 12 ? " …" : ""}; ${[...system].join(", ")} draws them instead`,
      };
    });
  } finally {
    await page.evaluate(() => document.querySelectorAll("[data-ms-glyph]").forEach((el) => el.removeAttribute("data-ms-glyph")));
    await cdp.detach();
  }
}

/** Runs inside the page. Photos need about 150 pixels per inch at their printed size; 300 is ideal. */
function resolutionInPage(unitScale: number) {
  const issues: { kind: string; nodeId?: string; detail: string }[] = [];
  for (const img of Array.from(document.querySelectorAll<HTMLImageElement>(".ms-page img"))) {
    if (!img.naturalWidth || !img.naturalHeight) continue;
    // Drawn patterns are vector: they print sharp at any size.
    if (img.hasAttribute("data-vector")) continue;
    const r = img.getBoundingClientRect();
    // object-fit: cover scales the image to the larger of the two ratios.
    const cssPerImagePx = Math.max(r.width / img.naturalWidth, r.height / img.naturalHeight);
    const ppi = 96 / cssPerImagePx;
    if (ppi < 150) {
      const owner = img.closest<HTMLElement>("[data-node-id]")?.dataset.nodeId;
      const mm = (v: number) => Math.round(v / unitScale);
      issues.push({ kind: "low-resolution", nodeId: owner, detail: `The photo prints at ${Math.round(ppi)} ppi at ${mm(r.width)} × ${mm(r.height)} mm; it needs 150 or more` });
    }
  }
  return issues;
}

interface TextRun {
  nodeId: string;
  rects: { x: number; y: number; w: number; h: number }[];
  rgb: [number, number, number];
  alpha: number;
  large: boolean;
}

/**
 * Contrast against what is really behind the text, photos included: hide the text, take a
 * screenshot, and sample the pixels under each line. WCAG AA: 4.5:1, or 3:1 for large text.
 */
async function contrast(page: Page, args: DeepCheckArgs): Promise<DeepIssue[]> {
  const count = await page.locator(".ms-page").count();
  const found: DeepIssue[] = [];
  for (let i = 0; i < count; i++) found.push(...(await contrastOnPage(page, args, i)));
  return found;
}

async function contrastOnPage(page: Page, args: DeepCheckArgs, index: number): Promise<DeepIssue[]> {
  const runs = (await page.evaluate(textRunsInPage, { ...args, index })) as TextRun[];
  if (runs.length === 0) return [];
  const pageEl = page.locator(".ms-page").nth(index);
  await page.evaluate(() => {
    const s = document.createElement("style");
    s.id = "ms-hide-text";
    s.textContent = ".ms-page,.ms-page *{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important}";
    document.head.append(s);
  });
  let shot: Buffer;
  try {
    // One CSS pixel per sample is plenty for a background; the 2× device pixels quadruple the cost.
    shot = await pageEl.screenshot({ animations: "disabled", scale: "css" });
  } finally {
    await page.evaluate(() => document.getElementById("ms-hide-text")?.remove());
  }
  return (await page.evaluate(scoreInPage, { png: shot.toString("base64"), runs, index })) as DeepIssue[];
}

/** Runs inside the page: every text line's box, colour, opacity and size class. */
function textRunsInPage(args: { unit: "mm" | "px"; canvasW: number; index: number }) {
  const pageEl = document.querySelectorAll<HTMLElement>(".ms-page")[args.index]!;
  const origin = pageEl.getBoundingClientRect();
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const toRgb = (color: string): [number, number, number, number] => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = "#000";
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return [d[0]!, d[1]!, d[2]!, d[3]! / 255];
  };
  // Social canvases are seen on a phone about 390 px wide; print is seen at its own size.
  const shownPt = (px: number) => (args.unit === "px" ? px * (390 / args.canvasW) : px) * 0.75;
  const runs: { nodeId: string; rects: { x: number; y: number; w: number; h: number }[]; rgb: [number, number, number]; alpha: number; large: boolean }[] = [];
  const walker = document.createTreeWalker(pageEl, NodeFilter.SHOW_TEXT);
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    if (!t.textContent?.trim()) continue;
    const el = t.parentElement!;
    // Placeholder labels go when the photo arrives; separators are decoration.
    if (el.closest(".ms-placeholder, .ms-price-sep")) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden") continue;
    const [r, g, b, a] = toRgb(cs.color);
    let alpha = a;
    for (let p: HTMLElement | null = el; p && p !== pageEl.parentElement; p = p.parentElement) alpha *= Number(getComputedStyle(p).opacity);
    if (alpha < 0.05) continue;
    const range = document.createRange();
    range.selectNodeContents(t);
    const rects = Array.from(range.getClientRects())
      .filter((q) => q.width > 0.5 && q.height > 0.5)
      .map((q) => ({ x: q.left - origin.left, y: q.top - origin.top, w: q.width, h: q.height }));
    if (rects.length === 0) continue;
    const pt = shownPt(parseFloat(cs.fontSize));
    const weight = Number(cs.fontWeight) || 400;
    runs.push({ nodeId: el.closest<HTMLElement>("[data-node-id]")?.dataset.nodeId ?? "page", rects, rgb: [r, g, b], alpha, large: pt >= 18 || (pt >= 14 && weight >= 700) });
  }
  return runs;
}

/** Runs inside the page: decodes the text-free screenshot and scores each run against it. */
async function scoreInPage(args: { png: string; runs: TextRun[]; index: number }) {
  const img = new Image();
  img.src = `data:image/png;base64,${args.png}`;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const pageW = document.querySelectorAll<HTMLElement>(".ms-page")[args.index]!.getBoundingClientRect().width;
  const k = img.naturalWidth / pageW;
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const lum = (r: number, g: number, b: number) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const worst = new Map<string, { ratio: number; need: number }>();
  for (const run of args.runs) {
    const ratios: number[] = [];
    for (const q of run.rects) {
      const x0 = Math.max(0, Math.floor(q.x * k));
      const y0 = Math.max(0, Math.floor(q.y * k));
      const w = Math.min(canvas.width - x0, Math.ceil(q.w * k));
      const h = Math.min(canvas.height - y0, Math.ceil(q.h * k));
      if (w <= 0 || h <= 0) continue;
      const data = ctx.getImageData(x0, y0, w, h).data;
      const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 400)));
      for (let y = 0; y < h; y += step) {
        for (let x = 0; x < w; x += step) {
          const i = (y * w + x) * 4;
          const bg: [number, number, number] = [data[i]!, data[i + 1]!, data[i + 2]!];
          // Text drawn at partial opacity is a blend of its colour and what is behind it.
          const fg = run.rgb.map((c, n) => c * run.alpha + bg[n]! * (1 - run.alpha)) as [number, number, number];
          const l1 = lum(...fg);
          const l2 = lum(...bg);
          ratios.push((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05));
        }
      }
    }
    if (ratios.length === 0) continue;
    // The 10th percentile: the darkest stretch of a photo counts, a stray pixel does not.
    ratios.sort((a, b) => a - b);
    const ratio = ratios[Math.floor(ratios.length * 0.1)]!;
    const need = run.large ? 3 : 4.5;
    const prev = worst.get(run.nodeId);
    if (ratio < need && (!prev || ratio / need < prev.ratio / prev.need)) worst.set(run.nodeId, { ratio, need });
  }
  return [...worst].map(([nodeId, { ratio, need }]) => ({
    kind: "low-contrast",
    nodeId,
    detail: `Text contrast is ${Math.round(ratio * 10) / 10}:1 against what is behind it; it needs ${need}:1`,
  }));
}
