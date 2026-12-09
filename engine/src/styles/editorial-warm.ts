import type { StyleDefinition } from "./types";

export const editorialWarm: StyleDefinition = {
  id: "editorial-warm",
  name: "Editorial warm",
  description: "Serif headings, cream paper, dotted price leaders, terracotta accent",
  fonts: {
    display: { family: "Fraunces", pkg: "fraunces", weights: [400, 600], fallback: "Georgia, serif", companions: [{ family: "Noto Serif Devanagari", pkg: "noto-serif-devanagari", weights: [400, 600], subset: "devanagari" }] },
    body: { family: "Inter", pkg: "inter", weights: [400, 500, 600], fallback: "system-ui, sans-serif", companions: [{ family: "Noto Sans Devanagari", pkg: "noto-sans-devanagari", weights: [400, 500, 600], subset: "devanagari" }] },
  },
  palette: { paper: "#F4EEE3", ink: "#2A211C", accent: "#A8432A" },
  roles: {
    display: { font: "display", sizePt: 30, weight: 400, lineHeight: 1.0, letterSpacingEm: -0.01 },
    heading: { font: "display", sizePt: 18, weight: 600, lineHeight: 1.15 },
    subheading: { font: "display", sizePt: 13, weight: 400, lineHeight: 1.3, italic: true },
    body: { font: "body", sizePt: 10, weight: 400, lineHeight: 1.45 },
    caption: { font: "body", sizePt: 8, weight: 400, lineHeight: 1.35, color: "muted" },
    label: { font: "body", sizePt: 8, weight: 600, lineHeight: 1.2, letterSpacingEm: 0.18, upper: true, color: "accent" },
  },
  list: {
    sectionTitle: { font: "body", sizePt: 8.5, weight: 600, lineHeight: 1.2, letterSpacingEm: 0.16, upper: true, color: "accent" },
    itemName: { font: "display", sizePt: 11.5, weight: 600, lineHeight: 1.25 },
    itemPrice: { font: "display", sizePt: 11.5, weight: 600, lineHeight: 1.25 },
    itemDesc: { font: "body", sizePt: 8.5, weight: 400, lineHeight: 1.35, color: "muted" },
    itemGapPt: 7,
    titleGapPt: 8,
    priceFormat: "bare",
  },
  dietMarks: true,
  divider: { weightPt: 0.75, color: "rule" },
};
