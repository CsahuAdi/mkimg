import type { Scene } from "../schema";
import type { FontFamily, StyleDefinition, TypeRole } from "../styles";
import { num } from "./util";

/**
 * Sizes are written against two CSS variables so the text fitter can try sizes in a loaded page
 * without re-rendering: --ms-t (type scale) and --ms-lh (leading). Nodes override both.
 */
/**
 * A vertical space that grows with the page's spacing (--ms-sp, 1 by default): the base gap times
 * the spacing, plus `extraPt` per step above 1, so styles with no gap still open up a little.
 */
export function spaced(basePt: number, extraPt: number): string {
  return `calc(${pt(basePt)} * var(--ms-sp) + ${pt(extraPt)} * (var(--ms-sp) - 1))`;
}

/** The gap above a stat, chart, steps or table, in points at the page's type scale. */
export const FIGURE_GAP_PT = 10;

export function pt(size: number): string {
  return `calc(${num(size)}pt * var(--ms-t))`;
}

function roleCss(role: TypeRole): string {
  const parts = [
    `font-family:var(--ms-font-${role.font})`,
    `font-size:${pt(role.sizePt)}`,
    `font-weight:${role.weight}`,
    `line-height:calc(${role.lineHeight} * var(--ms-lh))`,
  ];
  if (role.letterSpacingEm) parts.push(`letter-spacing:${role.letterSpacingEm}em`);
  if (role.upper) parts.push("text-transform:uppercase");
  if (role.italic) parts.push("font-style:italic");
  parts.push(`color:var(--ms-${role.color ?? "ink"})`);
  return parts.join(";");
}

function fontStack(family: FontFamily): string {
  return [family.family, ...(family.companions ?? []).map((c) => c.family)].map((f) => `"${f}"`).join(", ") + `, ${family.fallback}`;
}

/** Style tokens become CSS custom properties, so switching style only swaps variables. */
export function sceneCss(scene: Scene, style: StyleDefinition): string {
  const { canvas } = scene;
  const u = canvas.unit;
  const { grid } = canvas;
  const palette = { ...style.palette, ...scene.style.overrides };
  const L = style.list;

  return [
    `@page{size:${num(canvas.w)}${u} ${num(canvas.h)}${u};margin:0}`,
    `html,body{margin:0;padding:0;background:#fff}`,
    `*{box-sizing:border-box}`,
    `.ms-page{`,
    `--ms-t:${num(canvas.typeScale)};--ms-lh:1;--ms-sp:${num(canvas.spacing ?? 1)};`,
    // The page's own type scale, kept for text inside a node that sizes itself (a stat's label).
    `--ms-tp:var(--ms-t);`,
    `--ms-paper:${palette.paper};--ms-ink:${palette.ink};--ms-accent:${palette.accent};`,
    `--ms-muted:color-mix(in srgb,var(--ms-ink) 68%,var(--ms-paper));`,
    `--ms-rule:color-mix(in srgb,var(--ms-ink) 28%,var(--ms-paper));`,
    `--ms-placeholder:color-mix(in srgb,var(--ms-ink) 14%,var(--ms-paper));`,
    `--ms-font-display:${fontStack(style.fonts.display)};--ms-font-body:${fontStack(style.fonts.body)};`,
    // isolation: a background node (z below 0) stacks above the paper, not behind the page.
    `position:relative;isolation:isolate;overflow:hidden;width:${num(canvas.w)}${u};height:${num(canvas.h)}${u};`,
    `background:var(--ms-paper);color:var(--ms-ink);font-family:var(--ms-font-body);`,
    `-webkit-print-color-adjust:exact;print-color-adjust:exact;font-kerning:normal;text-rendering:geometricPrecision}`,
    // A page sequence prints one page per sheet; on screen the pages stack.
    `.ms-page:not(:last-of-type){break-after:page}`,
    `.ms-grid{position:absolute;inset:${num(grid.margin)}${u};display:grid;`,
    `grid-template-columns:repeat(${grid.cols},minmax(0,1fr));grid-template-rows:repeat(${grid.rows},minmax(0,1fr));`,
    `column-gap:${num(grid.gutter)}${u};row-gap:${num(grid.gutter)}${u}}`,
    `.ms-node{position:relative;min-width:0;min-height:0;overflow:hidden}`,
    `.ms-manual{position:absolute}`,
    // Text roles
    ...(["display", "heading", "subheading", "body", "caption", "label"] as const).map(
      (name) => `.ms-role-${name}{${roleCss(style.roles[name])}}`,
    ),
    `.ms-text{margin:0;overflow-wrap:break-word}`,
    // Display type shrinks to fit a long word (the fitter sees the overflow); it never breaks one.
    `.ms-role-display{overflow-wrap:normal}`,
    `.ms-tone-accent{color:var(--ms-accent)}.ms-tone-paper{color:var(--ms-paper)}`,
    // Icons sit in the line like a letter: an em square in the accent, inheriting on accent bands.
    `.ms-icon{display:inline-block;width:1em;height:1em;vertical-align:-0.14em;margin-inline-end:.4em;color:var(--ms-accent);flex:none}.ms-icon svg{display:block;width:100%;height:100%}.ms-tone-paper .ms-icon,.ms-tone-accent .ms-icon{color:inherit}`,
    `.ms-url{white-space:nowrap}`,
    // Indic and Arabic letters join into clusters; tracking pulls the clusters apart.
    `.ms-script{letter-spacing:0}`,
    `.ms-align-center{text-align:center}.ms-align-end{text-align:end}`,
    // Images
    `.ms-image img{display:block;width:100%;height:100%}`,
    `.ms-wash{position:absolute;inset:0;background:var(--ms-paper)}`,
    `.ms-mask-rounded{border-radius:${pt(4)}}`,
    // A circle stays round in any slot: the largest square that fits, aligned to the end.
    `.ms-mask-circle{container-type:size;display:flex;justify-content:flex-end;align-items:flex-start}`,
    `.ms-mask-circle>*{flex:none;width:min(100cqw,100cqh)!important;height:min(100cqw,100cqh)!important;border-radius:50%;overflow:hidden}`,
    `.ms-placeholder{width:100%;height:100%;background:var(--ms-placeholder);display:flex;align-items:flex-end;padding:${pt(6)}}`,
    `.ms-placeholder span{${roleCss({ ...style.roles.caption, color: "ink" })};opacity:.7}`,
    `.ms-mask-circle .ms-placeholder{align-items:center;justify-content:center;text-align:center}`,
    // Item lists
    `.ms-list-title{margin:0 0 ${spaced(L.titleGapPt, 2)};${roleCss(L.sectionTitle)}}`,
    `.ms-list-break{border:0;border-top:${pt(1)} solid var(--ms-rule);width:3em;margin:${pt(2)} 0 ${spaced(L.titleGapPt, 2)}}`,
    `.ms-items{list-style:none;margin:0;padding:0;display:grid;row-gap:${spaced(L.itemGapPt, 3)};column-gap:${pt(12)}}`,
    `.ms-item{break-inside:avoid}`,
    `.ms-item-line{display:flex;align-items:baseline;flex-wrap:wrap;column-gap:${pt(4)}}`,
    `.ms-item-name{${roleCss(L.itemName)}}`,
    `.ms-item-price{${roleCss(L.itemPrice)};font-variant-numeric:tabular-nums;white-space:nowrap;margin-left:auto}`,
    `.ms-price-label{font-weight:400;opacity:.75;margin-right:.2em}`,
    `.ms-price-sep{opacity:.5;margin:0 .35em}`,
    // Shared variant labels head columns of amounts; the column width is set per list in ch.
    `.ms-price-col{display:inline-block;min-width:var(--ms-pcol,auto);text-align:end}.ms-price-col+.ms-price-col{margin-left:.6em}`,
    `.ms-price-head .ms-price-label{margin-right:0}`,
    `.ms-list-title--cols{display:flex;align-items:baseline;gap:${pt(4)}}.ms-list-title--cols>.ms-price-head{margin-left:auto;text-transform:none;letter-spacing:0}`,
    `.ms-leader{flex:1 1 1em;min-width:1em;align-self:baseline;border-bottom:${pt(1)} dotted var(--ms-rule);transform:translateY(-.25em)}`,
    `.ms-list--ruled .ms-item{border-bottom:${pt(0.5)} solid var(--ms-rule);padding:${spaced(4, 1.5)} 0}`,
    `.ms-list--ruled .ms-items{row-gap:0}`,
    `.ms-list--ruled .ms-leader,.ms-list--stacked .ms-leader{border:0}`,
    `.ms-list--stacked .ms-item-price{margin-left:0;flex-basis:100%}`,
    `.ms-item-desc,.ms-item-addons{margin:${pt(1.5)} 0 0;${roleCss(L.itemDesc)}}`,
    `.ms-diet{flex:none;display:inline-block;width:${pt(7)};height:${pt(7)};border:${pt(0.9)} solid;position:relative;align-self:center;background:#fff}`,
    `.ms-diet::after{content:"";position:absolute;inset:18%}`,
    `.ms-diet--veg{border-color:#008A00}.ms-diet--veg::after{background:#008A00;border-radius:50%}`,
    `.ms-diet--non-veg{border-color:#7B3F00}.ms-diet--non-veg::after{background:#7B3F00;clip-path:polygon(50% 0,100% 100%,0 100%)}`,
    `.ms-diet--egg{border-color:#C98A00}.ms-diet--egg::after{background:#C98A00;border-radius:50%}`,
    `.ms-missing-price{color:var(--ms-accent);font-style:italic}`,
    // Shapes, dividers, groups, QR
    // The fill inside a shape node; the node itself (also .ms-shape) is sized by its slot and bleed.
    `.ms-shape:not(.ms-node){width:100%;height:100%}`,
    `.ms-fill-paper{background:var(--ms-paper)}.ms-fill-ink{background:var(--ms-ink)}.ms-fill-accent{background:var(--ms-accent)}.ms-fill-muted{background:var(--ms-muted)}`,
    `.ms-ellipse{border-radius:50%}`,
    `.ms-divider{display:flex;align-items:center}.ms-divider::before{content:"";flex:1;border-top:${pt(style.divider.weightPt)} solid var(--ms-${style.divider.color})}`,
    `.ms-divider--orn::after{content:"";flex:1;border-top:${pt(style.divider.weightPt)} solid var(--ms-${style.divider.color})}`,
    `.ms-orn{flex:none;display:block;height:min(100%, calc(10pt * var(--ms-t)));aspect-ratio:2;margin:0 calc(3pt * var(--ms-t))}.ms-orn svg{display:block;width:100%;height:100%}`,
    // Page decor: in the margin, above a background, under every element.
    `.ms-decor{position:absolute;inset:0;width:100%;height:100%;z-index:-5;pointer-events:none}`,
    `:is(.ms-decor,.ms-orn) .a{fill:var(--ms-accent)}:is(.ms-decor,.ms-orn) .m{fill:color-mix(in srgb,var(--ms-accent) 45%,var(--ms-paper))}:is(.ms-decor,.ms-orn) .r{fill:var(--ms-rule)}`,
    `:is(.ms-decor,.ms-orn) .s{fill:none;stroke:var(--ms-accent)}:is(.ms-decor,.ms-orn) .sm{fill:none;stroke:color-mix(in srgb,var(--ms-accent) 50%,var(--ms-paper))}`,
    `.ms-divider--vertical{justify-content:center}.ms-divider--vertical::before{flex:none;height:100%;border-top:0;border-left:${pt(style.divider.weightPt)} solid var(--ms-${style.divider.color})}`,
    `.ms-inner{display:block;flex:none}`,
    `.ms-group-flow{display:flex}.ms-group-flow>.ms-node{flex:none}`,
    `.ms-qr{display:flex;flex-direction:column;align-items:flex-end;justify-content:flex-end;gap:${pt(2)};color:var(--ms-ink)}`,
    `.ms-qr-code{display:block;height:100%;max-height:100%;aspect-ratio:1;min-height:0;flex:1 1 auto;background:#FFFFFF;color:#111111}`,
    // Scanners read dark modules on light reliably, so the code ignores the style's colours.
    `.ms-qr-label{${roleCss(style.roles.caption)};text-align:end}`,
    // Figures: stats, bar charts, steps and tables
    // A figure keeps a gap above it, set with the page's type, so it never runs into the line above.
    `.ms-stat>.ms-inner,.ms-chart>.ms-inner,.ms-steps>.ms-inner,.ms-table>.ms-inner{padding-top:calc(${FIGURE_GAP_PT}pt * var(--ms-tp))}`,
    `.ms-fig-title{margin:0 0 ${spaced(L.titleGapPt + 2, 3)};${roleCss(L.sectionTitle)}}`,
    // A stat's label: body size, but under half its figure's, so the figure leads.
    `.ms-stat{${roleCss({ ...style.roles.display, color: "accent" })};line-height:1}`,
    `.ms-stat-value{display:block;white-space:nowrap;line-height:1;font-variant-numeric:lining-nums}`,
    `.ms-stat-label{display:block;margin-top:calc(4pt * var(--ms-tp));${roleCss(style.roles.body)};font-size:clamp(8pt, .45em, calc(${num(style.roles.body.sizePt * 1.05)}pt * var(--ms-tp)));text-transform:none;letter-spacing:0}`,
    `.ms-bars{display:grid;grid-template-columns:fit-content(40%) minmax(0,1fr);column-gap:${pt(8)};row-gap:${spaced(5, 2)};align-items:center;${roleCss(style.roles.body)};font-size:${pt(style.roles.body.sizePt * 1.15)}}`,
    `.ms-bar-label{overflow-wrap:break-word}`,
    `.ms-bar-track{display:flex;align-items:center;min-width:0}`,
    // One colour for every bar; square at the zero baseline, rounded at the tip.
    `.ms-bar{flex:none;height:.8em;background:var(--ms-accent);border-radius:0 .22em .22em 0}`,
    `.ms-bar-value{flex:none;margin-left:.45em;white-space:nowrap;font-weight:600}`,
    `.ms-step-list{list-style:none;margin:0;padding:0;counter-reset:ms-step;display:grid;row-gap:${spaced(6, 3)}}`,
    `.ms-step{counter-increment:ms-step;display:grid;grid-template-columns:1.9em minmax(0,1fr);column-gap:.5em;align-items:baseline;${roleCss(style.roles.body)};font-size:${pt(style.roles.body.sizePt * 1.2)}}`,
    `.ms-step::before{content:counter(ms-step);font-family:var(--ms-font-display);font-weight:700;font-size:1.6em;line-height:1;color:var(--ms-accent);font-variant-numeric:lining-nums}`,
    `.ms-table-grid{width:100%;border-collapse:collapse;${roleCss(style.roles.body)};font-size:${pt(style.roles.body.sizePt * 1.1)}}`,
    `.ms-table-grid th{${roleCss(L.sectionTitle)};text-align:start;padding:0 .5em ${pt(4)} 0;border-bottom:${pt(1)} solid var(--ms-ink)}`,
    `.ms-table-grid td{padding:${spaced(4, 2)} .5em ${spaced(4, 2)} 0;border-bottom:${pt(0.5)} solid var(--ms-rule);vertical-align:baseline}`,
    `.ms-table-grid .ms-num{text-align:end}.ms-table-grid th:last-child,.ms-table-grid td:last-child{padding-right:0}`,
  ].join("\n");
}
