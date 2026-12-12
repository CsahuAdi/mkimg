import type { Asset, Block, Item, MenuDocument, NodeOf, Scene, SceneNode, Section } from "../schema";
import type { StyleDefinition } from "../styles";
import { pt, sceneCss } from "./css";
import { qrSvg } from "./qr";
import { isPatternId, patternSvg, svgDataUrl } from "../assets/patterns";
import { escapeHtml, formatAmount, num, resolveBinding } from "./util";
import { blockIcon, type IconChoice } from "../assets/icon-names";
import { iconSvg } from "../assets/icons";
import { autoDecor, autoDivider, decorSvg, dividerMotif } from "../assets/ornaments";

export interface RenderOptions {
  /** @font-face rules to embed. The exporter passes embedded fonts; tests can leave it out. */
  fontCss?: string;
  /** Turns an asset into an image URL. Assets it cannot resolve are drawn as labelled placeholders. */
  resolveAsset?: (asset: Asset, id: string) => string | undefined;
}

export interface RenderInput {
  menu: MenuDocument;
  scene: Scene;
  style: StyleDefinition;
}

const DIET_LABEL = { veg: "Vegetarian", "non-veg": "Non-vegetarian", egg: "Contains egg" } as const;

/**
 * Scene → HTML/CSS. A pure function: no clock, no randomness, no I/O,
 * so the same scene always gives the same output in the browser editor and the exporter.
 */
export function renderScene({ menu, scene, style }: RenderInput, options: RenderOptions = {}): string {
  if (scene.menu !== menu.id) {
    throw new Error(`Scene "${scene.id}" renders menu "${scene.menu}", but menu "${menu.id}" was given`);
  }
  if (scene.style.id !== style.id) {
    throw new Error(`Scene "${scene.id}" uses style "${scene.style.id}", but style "${style.id}" was given`);
  }
  const ctx: Ctx = { menu, scene, style, options };
  const decor = decorSvg(scene.decor?.page ?? autoDecor(menu), scene.canvas.w, scene.canvas.h, scene.canvas.grid.margin);

  const inGroup = new Set<string>();
  for (const node of Object.values(scene.nodes)) {
    if (node.type === "group") node.children.forEach((c) => inGroup.add(c));
  }
  const topLevel = Object.entries(scene.nodes)
    .filter(([id]) => !inGroup.has(id))
    .sort(([a, na], [b, nb]) => na.z - nb.z || (a < b ? -1 : a > b ? 1 : 0));

  // A page sequence prints as pages in order: each its own sheet, slide or carousel card.
  const pages = Array.from({ length: scene.pages }, (_, p) => {
    const here = topLevel.filter(([, n]) => n.page === p);
    const auto = here.filter(([, n]) => n.placement === "auto").map(([id, n]) => renderNode(ctx, id, n, "grid"));
    const manual = here.filter(([, n]) => n.placement === "manual").map(([id, n]) => renderNode(ctx, id, n, "page"));
    return `<main class="ms-page" data-page="${p}" data-scene-id="${escapeHtml(scene.id)}" data-style="${escapeHtml(style.id)}" data-unit="${scene.canvas.unit}">\n${decor}<div class="ms-grid">${auto.join("")}</div>\n${manual.join("")}\n</main>`;
  });

  return [
    "<!doctype html>",
    `<html lang="en"><head><meta charset="utf-8">`,
    `<title>${escapeHtml(menu.title)} · ${escapeHtml(scene.format)}</title>`,
    `<style>${options.fontCss ?? ""}\n${sceneCss(scene, style)}</style>`,
    `</head><body>`,
    ...pages,
    `</body></html>`,
  ].join("\n");
}

interface Ctx {
  menu: MenuDocument;
  scene: Scene;
  style: StyleDefinition;
  options: RenderOptions;
}

type Container = "grid" | "page" | "group";

function placementStyle(ctx: Ctx, node: SceneNode, container: Container): string {
  const u = ctx.scene.canvas.unit;
  const rules: string[] = [`z-index:${node.z}`];
  if (node.textScale !== undefined) rules.push(`--ms-t:${num(ctx.scene.canvas.typeScale * node.textScale)}`);
  if (node.leading !== undefined) rules.push(`--ms-lh:${num(node.leading)}`);
  const flexAlign = { start: "flex-start", center: "center", end: "flex-end" }[node.valign];
  if (node.type === "divider") {
    // A divider is a row flexbox holding its rule, so valign moves the rule across that row.
    if (node.orientation === "horizontal") rules.push(`align-items:${flexAlign}`);
  } else if (node.valign !== "start" && node.type !== "group") {
    // Groups lay out their own children, so valign applies to everything else.
    rules.push("display:flex", "flex-direction:column", `justify-content:${flexAlign}`);
  }
  if (container === "grid" && node.slot) {
    rules.push(`grid-column:${node.slot.col[0]} / ${node.slot.col[1] + 1}`, `grid-row:${node.slot.row[0]} / ${node.slot.row[1] + 1}`);
    const m = num(ctx.scene.canvas.grid.margin);
    if (node.bleed === "x" || node.bleed === "all") rules.push(`margin-left:-${m}${u}`, `margin-right:-${m}${u}`);
    if (node.bleed === "y" || node.bleed === "all") rules.push(`margin-top:-${m}${u}`, `margin-bottom:-${m}${u}`);
  }
  if (container === "page" && node.frame) {
    const f = node.frame;
    rules.push(`left:${num(f.x)}${u}`, `top:${num(f.y)}${u}`, `width:${num(f.w)}${u}`, `height:${num(f.h)}${u}`);
    if (f.rotation) rules.push(`transform:rotate(${num(f.rotation)}deg)`);
  }
  return rules.join(";");
}

function renderNode(ctx: Ctx, id: string, node: SceneNode, container: Container): string {
  const classes = ["ms-node", `ms-${node.type}`];
  if (container === "page") classes.push("ms-manual");
  let inner: string;
  let issue = "";
  switch (node.type) {
    case "image":
      classes.push(`ms-mask-${node.mask}`);
      inner = renderImage(ctx, node);
      break;
    case "text":
      inner = "";
      break;
    case "item-list":
      classes.push(`ms-list--${node.variant}`);
      inner = `<div class="ms-inner">${renderItemList(ctx, node)}</div>`;
      break;
    case "shape":
      inner = `<div class="ms-shape ms-fill-${node.fill}${node.shape === "ellipse" ? " ms-ellipse" : ""}"></div>`;
      break;
    case "divider": {
      classes.push(`ms-divider--${node.orientation}`);
      const motif = node.orientation === "horizontal" ? dividerMotif(ctx.scene.decor?.divider ?? autoDivider(ctx.style.id)) : "";
      if (motif) classes.push("ms-divider--orn");
      inner = motif ? `<span class="ms-orn">${motif}</span>` : "";
      break;
    }
    case "group": {
      const u = ctx.scene.canvas.unit;
      const children = node.children.map((childId) => renderNode(ctx, childId, ctx.scene.nodes[childId]!, "group")).join("");
      // A column's gap between sections grows with the page's spacing; a row's gap is horizontal and does not.
      const gap = node.direction === "column" ? `calc(${num(node.gap)}${u} * var(--ms-sp))` : `${num(node.gap)}${u}`;
      inner = `<div class="ms-inner ms-group-flow" style="flex-direction:${node.direction};gap:${gap}">${children}</div>`;
      break;
    }
    case "qr":
      inner = qrSvg(node.url, escapeHtml(node.label ?? `QR code for ${node.url}`));
      if (node.label) inner += `<span class="ms-qr-label">${escapeHtml(node.label)}</span>`;
      break;
    case "stat":
    case "chart":
    case "steps":
    case "table": {
      const block = resolveBinding(ctx.menu, node.bind) as Block | undefined;
      if (!block || block.type !== node.type) {
        inner = `<div class="ms-inner"></div>`;
        issue = ` data-issue="empty-binding"`;
        break;
      }
      if (node.type === "stat") classes.push(`ms-align-${node.align}`);
      inner = `<div class="ms-inner">${renderFigure(ctx, node, block)}</div>`;
      break;
    }
  }
  // Text, lists and groups hold one block-level .ms-inner. Its laid-out size is what the
  // content needs, so the checker can compare it with the slot exactly, in any font.
  let style = placementStyle(ctx, node, container);


  if (node.type === "text") {
    const value = resolveBinding(ctx.menu, node.bind);
    const text = Array.isArray(value) ? value.map(String).join(" · ") : value === undefined ? "" : String(value);
    const role = ctx.style.roles[node.role];
    if (node.fit) {
      style += `;font-size:clamp(${num(node.fit.minPt)}pt, ${pt(role.sizePt)}, ${num(node.fit.maxPt)}pt)`;
    }
    const tag = node.role === "display" ? "h1" : node.role === "heading" ? "h2" : "p";
    const issue = text ? "" : ` data-issue="empty-binding"`;
    const tone = node.tone === "accent" || node.tone === "paper" ? ` ms-tone-${node.tone}` : "";
    const mark = text ? iconHtml(boundIcon(ctx.menu, node.bind)) : "";
    return `<${tag} class="${classes.join(" ")} ms-role-${node.role} ms-align-${node.align}${tone}" ${attrs(id, node, style)}${issue}><span class="ms-inner">${mark}${textHtml(text)}</span></${tag}>`;
  }
  if (node.type === "stat" && node.fit) {
    style += `;font-size:clamp(${num(node.fit.minPt)}pt, ${pt(ctx.style.roles.display.sizePt)}, ${num(node.fit.maxPt)}pt)`;
  }
  return `<div class="${classes.join(" ")}" ${attrs(id, node, style)}${issue}>${inner}</div>`;
}

type FigureNode = NodeOf<"stat"> | NodeOf<"chart"> | NodeOf<"steps"> | NodeOf<"table">;

/** The rows or items a node shows: its range, or all. */
function shown<T>(all: T[], node: FigureNode): { from: number; list: T[] } {
  const range = node.type === "stat" ? undefined : node.range;
  if (!range) return { from: 0, list: all };
  return { from: range[0], list: all.slice(range[0], range[1]) };
}

/** A figure drawn from its block's data: every number printed is one the owner gave. */
function renderFigure(ctx: Ctx, node: FigureNode, block: Block): string {
  const title = (text: string | undefined) => (text && node.type !== "stat" && node.showTitle ? `<p class="ms-fig-title">${textHtml(text)}</p>` : "");
  switch (block.type) {
    case "stat":
      return `<span class="ms-stat-value">${textHtml(block.value)}</span><span class="ms-stat-label">${iconHtml(blockIcon(block))}${textHtml(block.text)}</span>`;
    case "chart": {
      const locale = ctx.menu.currency === "INR" ? "en-IN" : "en-GB";
      const printed = block.rows.map((r) => r.shown ?? new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(r.value));
      // The largest value and the widest printed value of the whole chart, not of this page's rows,
      // so a chart split across pages keeps one scale.
      const max = Math.max(...block.rows.map((r) => r.value));
      // Every bar's length is its share of the largest, measured from zero; the widest value's
      // room is kept clear at the end of every track so each value prints at its own bar's tip.
      const widest = Math.max(...printed.map((t) => t.length));
      const { from, list } = shown(block.rows, node);
      const rows = list
        .map((r, j) => {
          const i = from + j;
          const share = max > 0 ? r.value / max : 0;
          return (
            `<span class="ms-bar-label">${textHtml(r.label)}</span>` +
            `<span class="ms-bar-track"><span class="ms-bar" data-value="${num(r.value)}" data-max="${num(max)}" style="width:calc((100% - var(--ms-vw)) * ${num(share)})"></span>` +
            `<span class="ms-bar-value">${textHtml(printed[i]!)}</span></span>`
          );
        })
        .join("");
      // Split across pages, every page sets its labels in the same column, sized for the whole chart's
      // longest label, so the bars share a baseline and a scale from page to page.
      const labels = node.type === "chart" && node.range ? `;grid-template-columns:min(40%, ${Math.max(...block.rows.map((r) => r.label.length)) + 1}ch) minmax(0,1fr)` : "";
      return `${title(block.text)}<div class="ms-bars" role="list" data-block="${escapeHtml(node.bind)}" style="--ms-vw:calc(${widest}ch + .6em)${labels}">${rows}</div>`;
    }
    case "steps": {
      const { from, list } = shown(block.items, node);
      const start = from ? ` style="counter-reset:ms-step ${from}"` : "";
      return `${title(block.text)}<ol class="ms-step-list"${start}>${list.map((t) => `<li class="ms-step"><span class="ms-step-text">${textHtml(t)}</span></li>`).join("")}</ol>`;
    }
    case "table": {
      // Columns of plain figures (amounts, counts, percentages) align on the right.
      const figure = /^[₹$€£]?\s?[\d.,]+\s?%?$/;
      const numeric = block.head.map((_, c) => block.rows.every((row) => !row[c] || figure.test(row[c]!.trim())) && block.rows.some((row) => row[c]));
      const cell = (tag: "th" | "td", text: string, c: number) => `<${tag}${numeric[c] ? ` class="ms-num"` : ""}>${textHtml(text)}</${tag}>`;
      const head = `<thead><tr>${block.head.map((h, c) => cell("th", h, c)).join("")}</tr></thead>`;
      const body = `<tbody>${shown(block.rows, node).list.map((row) => `<tr>${row.map((t, c) => cell("td", t, c)).join("")}</tr>`).join("")}</tbody>`;
      return `${title(block.text)}<table class="ms-table-grid">${head}${body}</table>`;
    }
    default:
      return "";
  }
}

function attrs(id: string, node: SceneNode, style: string): string {
  return `data-node-id="${escapeHtml(id)}" data-placement="${node.placement}" style="${style}"`;
}

function renderImage(ctx: Ctx, node: NodeOf<"image">): string {
  const asset = ctx.scene.assets[node.asset]!;
  const wash = node.wash ? `<span class="ms-wash" style="opacity:${num(node.wash)}"></span>` : "";
  // A pattern is drawn here, from the scene's own colours, so it needs no asset store.
  const pattern = asset.src.startsWith("pattern:") ? asset.src.slice("pattern:".length) : undefined;
  if (pattern && isPatternId(pattern)) {
    const { canvas } = ctx.scene;
    const k = canvas.unit === "mm" ? 96 / 25.4 : 1;
    const palette = { ...ctx.style.palette, ...ctx.scene.style.overrides };
    const svg = patternSvg(pattern, { paper: palette.paper, ink: palette.ink, accent: palette.accent }, canvas.w * k, canvas.h * k);
    return `<img src="${svgDataUrl(svg)}" alt="" data-vector style="object-fit:cover">${wash}`;
  }
  const url = asset.src.startsWith("placeholder:") ? undefined : ctx.options.resolveAsset?.(asset, node.asset);
  if (!url) {
    const label = asset.src.startsWith("placeholder:") ? asset.src.slice("placeholder:".length) : `Missing image: ${node.asset}`;
    return `<div class="ms-placeholder" role="img" aria-label="${escapeHtml(node.alt ?? label)}"><span>${escapeHtml(label)}</span></div>`;
  }
  const [fx, fy] = asset.focal;
  return `<img src="${escapeHtml(url)}" alt="${escapeHtml(node.alt ?? "")}" style="object-fit:${node.fit};object-position:${num(fx * 100)}% ${num(fy * 100)}%">${wash}`;
}

function renderItemList(ctx: Ctx, node: NodeOf<"item-list">): string {
  const sectionId = node.bind.replace(/^(content|menu):\/sections\//, "");
  const section = ctx.menu.sections[sectionId] as Section | undefined;
  if (!section) {
    return `<p class="ms-text ms-role-caption" data-issue="empty-binding">Missing section: ${escapeHtml(sectionId)}</p>`;
  }
  const all = section.order
    .map((itemId) => [itemId, ctx.menu.items[itemId]] as const)
    .filter((entry): entry is readonly [string, Item] => Boolean(entry[1]?.available));
  // Price columns are worked out from the whole section, so a section split across pages lines up the same.
  const items = node.range ? all.slice(node.range[0], node.range[1]) : all;
  const shared = sharedPriceLabels(all.map(([, item]) => item));
  const fmt = ctx.style.list.priceFormat;
  // Shared variant labels print once, as column headings, so each line carries amounts only.
  let head = "";
  let listStyle = node.columns > 1 ? `grid-template-columns:repeat(${node.columns},minmax(0,1fr))` : "";
  if (shared) {
    const widest = Math.max(
      ...shared.map((l) => l.length),
      ...all.flatMap(([, item]) => item.prices.map((p) => formatAmount(p.amount, ctx.menu.currency, fmt).length)),
    );
    listStyle += `${listStyle ? ";" : ""}--ms-pcol:${widest + 0.5}ch`;
    head = `<span class="ms-item-price ms-price-head" aria-hidden="true">${shared.map((l) => `<span class="ms-price-col ms-price-label">${textHtml(l)}</span>`).join("")}</span>`;
  }
  const heading = node.showHeading || head ? `<h3 class="ms-list-title${head ? " ms-list-title--cols" : ""}"${listStyle.includes("--ms-pcol") ? ` style="--ms-pcol:${listStyle.split("--ms-pcol:")[1]}"` : ""}>${node.showHeading ? `<span>${iconHtml(sectionIcon(section.icon))}${textHtml(section.name)}</span>` : "<span></span>"}${head}</h3>` : "";
  const style = listStyle ? ` style="${listStyle}"` : "";
  // Dishes the owner gave no heading still need to read as their own group, not more of the
  // section above: a short rule stands where a heading would.
  const separate = !heading && section.untitled && ctx.menu.sectionOrder.length > 1 ? `<hr class="ms-list-break">` : "";
  return `${separate}${heading}<ul class="ms-items"${style}>${items.map(([itemId, item]) => renderItem(ctx, itemId, item, Boolean(shared))).join("")}</ul>`;
}

/** The variant labels every priced dish in a section shares, such as Half and Full; undefined if they differ. */
function sharedPriceLabels(items: Item[]): string[] | undefined {
  const priced = items.filter((item) => item.prices.length > 0);
  if (priced.length < 2) return undefined;
  const first = priced[0]!.prices.map((p) => p.label ?? "");
  if (first.length < 2 || first.some((l) => !l)) return undefined;
  const same = priced.every((item) => item.prices.length === first.length && item.prices.every((p, i) => p.label === first[i]));
  return same ? first : undefined;
}

function renderItem(ctx: Ctx, itemId: string, item: Item, priceColumns = false): string {
  const { style, menu } = ctx;
  const parts: string[] = [];
  if (style.dietMarks && item.diet) {
    parts.push(`<span class="ms-diet ms-diet--${item.diet}" role="img" aria-label="${DIET_LABEL[item.diet]}"></span>`);
  }
  parts.push(`<span class="ms-item-name">${textHtml(item.name)}</span>`, `<span class="ms-leader" aria-hidden="true"></span>`);

  let issue = "";
  if (item.prices.length === 0) {
    issue = ` data-issue="missing-price"`;
    parts.push(`<span class="ms-item-price ms-missing-price">Price needed</span>`);
  } else {
    const fmt = style.list.priceFormat;
    const prices = priceColumns
      ? item.prices.map((p) => `<span class="ms-price-col">${escapeHtml(formatAmount(p.amount, menu.currency, fmt))}</span>`).join("")
      : item.prices
      .map((p) => {
        const amount = escapeHtml(formatAmount(p.amount, menu.currency, fmt));
        return p.label ? `<span class="ms-price-label">${textHtml(p.label)}</span>${amount}` : amount;
      })
      .join(`<span class="ms-price-sep" aria-hidden="true">/</span>`);
    parts.push(`<span class="ms-item-price">${prices}</span>`);
  }

  let html = `<li class="ms-item" data-item-id="${escapeHtml(itemId)}"${issue}><div class="ms-item-line">${parts.join("")}</div>`;
  // Descriptions appear only when the owner supplied one.
  if (item.desc) html += `<p class="ms-item-desc">${textHtml(item.desc)}</p>`;
  if (item.addons.length) {
    const addons = item.addons.map((a) => `${textHtml(a.name)} ${escapeHtml(formatAmount(a.amount, menu.currency, style.list.priceFormat))}`);
    html += `<p class="ms-item-addons">Add: ${addons.join(" · ")}</p>`;
  }
  return `${html}</li>`;
}

/** Scripts whose letters join into clusters, which letter-spacing would pull apart. */
const JOINING_SCRIPT = /[\p{sc=Deva}\p{sc=Beng}\p{sc=Guru}\p{sc=Gujr}\p{sc=Orya}\p{sc=Taml}\p{sc=Telu}\p{sc=Knda}\p{sc=Mlym}\p{sc=Sinh}\p{sc=Thai}\p{sc=Arab}][\p{sc=Deva}\p{sc=Beng}\p{sc=Guru}\p{sc=Gujr}\p{sc=Orya}\p{sc=Taml}\p{sc=Telu}\p{sc=Knda}\p{sc=Mlym}\p{sc=Sinh}\p{sc=Thai}\p{sc=Arab}\p{M}\u200C\u200D]*/gu;

/** Escaped text, with runs of joining scripts wrapped so the style's tracking does not break them. */
/** The icon of the block a text binding reads from ("content:/blocks/<id>/text"), if it has one. */
function boundIcon(menu: MenuDocument, bind: string): IconChoice | undefined {
  const m = /^(?:content|menu):\/blocks\/([^/]+)\/text$/.exec(bind);
  const block = m ? menu.blocks[m[1]!.replace(/~1/g, "/").replace(/~0/g, "~")] : undefined;
  return block && "text" in block ? blockIcon(block as Parameters<typeof blockIcon>[0]) : undefined;
}

/** A section shows an icon only when the owner chose one. */
function sectionIcon(icon: IconChoice | undefined): IconChoice | undefined {
  return icon === "none" ? undefined : icon;
}

/** A small line icon drawn in the accent, sized to the text beside it. */
function iconHtml(name: IconChoice | undefined): string {
  return name && name !== "none" ? `<span class="ms-icon">${iconSvg(name)}</span>` : "";
}

export function textHtml(text: string): string {
  // A web address prints without its scheme, and breaks only after a slash, never mid-word.
  const parts = text.split(/(https?:\/\/\S+)/);
  return parts
    .map((part, i) => {
      if (i % 2 === 0) return escapeHtml(part).replace(JOINING_SCRIPT, (run) => `<span class="ms-script">${run}</span>`);
      const shown = part.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
      const pieces = shown.split("/");
      return pieces.map((p, k) => `<span class="ms-url">${escapeHtml(p)}${k < pieces.length - 1 ? "/" : ""}</span>`).join("<wbr>");
    })
    .join("");
}
