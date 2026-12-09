import type { StyleDefinition } from "./types";

export const cleanModern: StyleDefinition = {
  id: "clean-modern",
  name: "Clean modern",
  description: "Geometric sans on white, round photo, thin rules, one green accent",
  fonts: {
    display: { family: "Space Grotesk", pkg: "space-grotesk", weights: [400, 500, 700], fallback: "system-ui, sans-serif", companions: [{ family: "Mukta", pkg: "mukta", weights: [400, 500, 700], subset: "devanagari" }] },
    body: { family: "Space Grotesk", pkg: "space-grotesk", weights: [400, 500, 700], fallback: "system-ui, sans-serif", companions: [{ family: "Mukta", pkg: "mukta", weights: [400, 500, 700], subset: "devanagari" }] },
  },
  palette: { paper: "#FFFFFF", ink: "#111111", accent: "#1F6F4A" },
  roles: {
    display: { font: "display", sizePt: 32, weight: 700, lineHeight: 1.02, letterSpacingEm: -0.02 },
    heading: { font: "display", sizePt: 18, weight: 700, lineHeight: 1.1, letterSpacingEm: -0.01 },
    subheading: { font: "display", sizePt: 12, weight: 500, lineHeight: 1.3 },
    body: { font: "body", sizePt: 10, weight: 400, lineHeight: 1.45 },
    caption: { font: "body", sizePt: 8, weight: 400, lineHeight: 1.35, color: "muted" },
    label: { font: "body", sizePt: 9, weight: 500, lineHeight: 1.2, color: "accent" },
  },
  list: {
    sectionTitle: { font: "body", sizePt: 9.5, weight: 500, lineHeight: 1.2, color: "accent" },
    itemName: { font: "body", sizePt: 11, weight: 400, lineHeight: 1.3 },
    itemPrice: { font: "body", sizePt: 11, weight: 500, lineHeight: 1.3 },
    itemDesc: { font: "body", sizePt: 8.5, weight: 400, lineHeight: 1.35, color: "muted" },
    itemGapPt: 0,
    titleGapPt: 4,
    priceFormat: "bare",
  },
  dietMarks: true,
  divider: { weightPt: 0.5, color: "rule" },
};
