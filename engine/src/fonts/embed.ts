import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { CompanionFont, FontFamily, StyleDefinition } from "../styles";

const require = createRequire(import.meta.url);

/** Fontsource's subset ranges. latin-ext carries ₹ (U+20B9) and other currency signs. */
const SUBSETS = {
  latin:
    "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
  "latin-ext":
    "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF",
  devanagari: "U+0900-097F,U+1CD0-1CF9,U+200C-200D,U+20A8,U+20B9,U+20F0,U+25CC,U+A830-A839,U+A8E0-A8FF,U+11B00-11B09",
} as const;
type Subset = keyof typeof SUBSETS;

const cache = new Map<string, string>();

function familyCss(font: Pick<FontFamily, "family" | "pkg" | "weights">, italic: boolean, subsets: Subset[] = ["latin", "latin-ext"]): string {
  const dir = join(dirname(require.resolve(`@fontsource/${font.pkg}/package.json`)), "files");
  const rules: string[] = [];
  for (const weight of font.weights) {
    for (const subset of subsets) {
      const range = SUBSETS[subset];
      const file = join(dir, `${font.pkg}-${subset}-${weight}-${italic ? "italic" : "normal"}.woff2`);
      let data: Buffer;
      try {
        data = readFileSync(file);
      } catch {
        continue; // Not every family ships every weight in italic.
      }
      rules.push(
        `@font-face{font-family:"${font.family}";font-style:${italic ? "italic" : "normal"};font-weight:${weight};font-display:block;` +
          `src:url(data:font/woff2;base64,${data.toString("base64")}) format("woff2");unicode-range:${range}}`,
      );
    }
  }
  return rules.join("\n");
}

/** Letters of each companion subset's script: a companion is embedded only when the text uses it. */
const SCRIPT_TEST: Record<CompanionFont["subset"], RegExp> = { devanagari: /\p{sc=Deva}/u };

/**
 * @font-face rules for a style's fonts, embedded as data URLs so exports never depend on the
 * network and render the same everywhere. Pass the page's text to leave out companion fonts for
 * scripts it does not use; each is several hundred kilobytes.
 */
export function embeddedFontCss(style: StyleDefinition, text?: string): string {
  const needed = (c: CompanionFont) => text === undefined || SCRIPT_TEST[c.subset].test(text);
  const key = `${style.id}|${[style.fonts.display, style.fonts.body].flatMap((f) => f.companions ?? []).filter(needed).map((c) => c.pkg).join(",")}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const families = new Map<string, FontFamily>();
  const companions = new Map<string, CompanionFont>();
  for (const font of [style.fonts.display, style.fonts.body]) {
    families.set(font.pkg, font);
    for (const c of font.companions ?? []) if (needed(c)) companions.set(c.pkg, c);
  }
  const usesItalic = Object.values(style.roles).some((r) => r.italic);
  // Companions ship no italics; the browser slants them when a role asks for italic.
  const css = [
    ...[...families.values()].flatMap((font) => [familyCss(font, false), usesItalic ? familyCss(font, true) : ""]),
    ...[...companions.values()].map((c) => familyCss(c, false, [c.subset])),
  ]
    .filter(Boolean)
    .join("\n");
  cache.set(key, css);
  return css;
}
