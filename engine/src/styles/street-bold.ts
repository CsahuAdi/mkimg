import type { StyleDefinition } from "./types";

export const streetBold: StyleDefinition = {
  id: "street-bold",
  name: "Street bold",
  description: "Condensed capitals on near-black, yellow prices, full-bleed photo",
  fonts: {
    display: { family: "Oswald", pkg: "oswald", weights: [500, 700], fallback: "Impact, sans-serif", companions: [{ family: "Khand", pkg: "khand", weights: [500, 700], subset: "devanagari" }] },
    body: { family: "Inter", pkg: "inter", weights: [400, 500, 600], fallback: "system-ui, sans-serif", companions: [{ family: "Noto Sans Devanagari", pkg: "noto-sans-devanagari", weights: [400, 500, 600], subset: "devanagari" }] },
  },
  palette: { paper: "#161513", ink: "#F5F1E8", accent: "#F2C230" },
  roles: {
    display: { font: "display", sizePt: 44, weight: 700, lineHeight: 0.95, upper: true },
    heading: { font: "display", sizePt: 20, weight: 700, lineHeight: 1.05, upper: true },
    subheading: { font: "display", sizePt: 13, weight: 500, lineHeight: 1.2, upper: true, letterSpacingEm: 0.06 },
    body: { font: "body", sizePt: 10, weight: 400, lineHeight: 1.45 },
    caption: { font: "body", sizePt: 8, weight: 400, lineHeight: 1.35, color: "muted" },
    label: { font: "display", sizePt: 10, weight: 500, lineHeight: 1.2, letterSpacingEm: 0.14, upper: true, color: "accent" },
  },
  list: {
    sectionTitle: { font: "display", sizePt: 11, weight: 500, lineHeight: 1.2, letterSpacingEm: 0.14, upper: true, color: "accent" },
    itemName: { font: "display", sizePt: 13, weight: 500, lineHeight: 1.2, upper: true, letterSpacingEm: 0.02 },
    itemPrice: { font: "display", sizePt: 13, weight: 500, lineHeight: 1.2, color: "accent" },
    itemDesc: { font: "body", sizePt: 8.5, weight: 400, lineHeight: 1.35, color: "muted" },
    itemGapPt: 6,
    titleGapPt: 7,
    priceFormat: "bare",
  },
  dietMarks: true,
  divider: { weightPt: 1, color: "accent" },
};
