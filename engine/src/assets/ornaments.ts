import type { MenuDocument } from "../schema/menu";

/**
 * Ornaments drawn by code in the page's own colours: a page decor in the margin, and a motif at
 * the middle of each divider. They take their colours from CSS variables, so a colour change or
 * another style recolours them, and they stay inside the page margin, where no text goes, under
 * every element: a photo or a band covers them.
 */

export const DECOR_IDS = ["none", "frame", "corners", "stars", "confetti", "diyas", "leaves"] as const;
export type DecorId = (typeof DECOR_IDS)[number];
export const DECOR_NAMES: Record<DecorId, string> = {
  none: "None",
  frame: "Frame",
  corners: "Corners",
  stars: "Stars",
  confetti: "Confetti",
  diyas: "Diyas",
  leaves: "Leaves",
};

export const DIVIDER_ORNAMENTS = ["plain", "diamond", "dots", "flourish", "star"] as const;
export type DividerOrnament = (typeof DIVIDER_ORNAMENTS)[number];
export const DIVIDER_NAMES: Record<DividerOrnament, string> = { plain: "Plain line", diamond: "Diamond", dots: "Three dots", flourish: "Flourish", star: "Star" };

/** The words a design is about: its name, lines and section names (never the items). */
export function themeText(menu: MenuDocument): string {
  return [menu.title, menu.subtitle ?? "", ...Object.values(menu.blocks).map((b) => ("text" in b ? (b.text ?? "") : "")), ...Object.values(menu.sections).map((s) => s.name)].join(" ");
}

const DECOR_THEMES: [RegExp, DecorId][] = [
  [/\b(diwali|deepavali|dhanteras|diyas?)\b/i, "diyas"],
  [/\b(christmas|xmas|new year|eid|holi|navratri|festive|festival|celebrat\w*|anniversary|grand opening|launch party|party)\b/i, "stars"],
];

/** The decor a page gets when the owner has not chosen one: a festival's motif, else none. */
export function autoDecor(menu: MenuDocument): DecorId {
  const text = themeText(menu);
  return DECOR_THEMES.find(([re]) => re.test(text))?.[1] ?? "none";
}

/** The divider motif a style draws when the owner has not chosen one. */
export function autoDivider(styleId: string): DividerOrnament {
  return styleId === "editorial-warm" ? "diamond" : "plain";
}

const r = (v: number) => Math.round(v * 100) / 100;

/** A small pseudo-random sequence, so the same page always scatters the same way. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** A four-pointed sparkle centred on (x, y). */
const sparkle = (x: number, y: number, s: number) => `M${r(x)} ${r(y - s)}Q${r(x + s * 0.18)} ${r(y - s * 0.18)} ${r(x + s)} ${r(y)}Q${r(x + s * 0.18)} ${r(y + s * 0.18)} ${r(x)} ${r(y + s)}Q${r(x - s * 0.18)} ${r(y + s * 0.18)} ${r(x - s)} ${r(y)}Q${r(x - s * 0.18)} ${r(y - s * 0.18)} ${r(x)} ${r(y - s)}Z`;

/** Points spread along the top and bottom margins, kept clear of the corners' edges. */
function bands(w: number, h: number, m: number, count: number, seed: number): { x: number; y: number; k: number }[] {
  const rand = seeded(seed);
  const out: { x: number; y: number; k: number }[] = [];
  for (let i = 0; i < count; i++) {
    const top = i % 2 === 0;
    const slot = Math.floor(i / 2);
    const per = Math.ceil(count / 2);
    const x = m * 0.6 + ((slot + 0.2 + rand() * 0.6) / per) * (w - m * 1.2);
    const y = top ? m * (0.22 + rand() * 0.33) : h - m * (0.22 + rand() * 0.33);
    out.push({ x, y, k: rand() });
  }
  return out;
}

/**
 * The page decor as an inline SVG over the whole page, in canvas units. `m` is the grid margin:
 * nothing is drawn further in than it, so text and lists never sit on an ornament.
 */
export function decorSvg(id: DecorId, w: number, h: number, m: number): string {
  if (id === "none" || m <= 0) return "";
  const s = Math.min(w, h);
  let body = "";
  switch (id) {
    case "frame": {
      const a = m * 0.42;
      const b = m * 0.58;
      body =
        `<rect class="s" x="${r(a)}" y="${r(a)}" width="${r(w - 2 * a)}" height="${r(h - 2 * a)}" stroke-width="${r(m * 0.035)}"/>` +
        `<rect class="sm" x="${r(b)}" y="${r(b)}" width="${r(w - 2 * b)}" height="${r(h - 2 * b)}" stroke-width="${r(m * 0.015)}"/>`;
      break;
    }
    case "corners": {
      const k = m * 0.4;
      const L = Math.min(m * 1.8, s * 0.16);
      const sw = r(m * 0.035);
      const d = m * 0.09;
      // Each arm its own stroke, square-capped so the corner closes.
      const i = k + m * 0.16;
      const one = `<path class="s" stroke-linecap="square" stroke-width="${sw}" d="M${r(k)} ${r(k + L)}V${r(k)}"/><path class="s" stroke-linecap="square" stroke-width="${sw}" d="M${r(k)} ${r(k)}H${r(k + L)}"/><path class="sm" stroke-linecap="square" stroke-width="${r(m * 0.018)}" d="M${r(i)} ${r(k + L * 0.62)}V${r(i)}"/><path class="sm" stroke-linecap="square" stroke-width="${r(m * 0.018)}" d="M${r(i)} ${r(i)}H${r(k + L * 0.62)}"/><path class="a" d="M${r(k)} ${r(k - d)}L${r(k + d)} ${r(k)}L${r(k)} ${r(k + d)}L${r(k - d)} ${r(k)}Z"/>`;
      body = [
        `<g>${one}</g>`,
        `<g transform="translate(${r(w)} 0) scale(-1 1)">${one}</g>`,
        `<g transform="translate(0 ${r(h)}) scale(1 -1)">${one}</g>`,
        `<g transform="translate(${r(w)} ${r(h)}) scale(-1 -1)">${one}</g>`,
      ].join("");
      break;
    }
    case "stars": {
      const pts = bands(w, h, m, 14, 11);
      body = pts.map((p, i) => `<path class="${i % 3 === 0 ? "m" : "a"}" d="${sparkle(p.x, p.y, m * (0.14 + p.k * 0.16))}"/>`).join("");
      break;
    }
    case "confetti": {
      const pts = bands(w, h, m, 22, 5);
      body = pts
        .map((p, i) => {
          const z = m * (0.08 + p.k * 0.07);
          const cls = ["a", "m", "a", "r"][i % 4];
          return i % 3 === 0
            ? `<circle class="${cls}" cx="${r(p.x)}" cy="${r(p.y)}" r="${r(z * 0.55)}"/>`
            : `<rect class="${cls}" x="${r(p.x - z)}" y="${r(p.y - z * 0.35)}" width="${r(z * 2)}" height="${r(z * 0.7)}" rx="${r(z * 0.2)}" transform="rotate(${Math.round(p.k * 160 - 80)} ${r(p.x)} ${r(p.y)})"/>`;
        })
        .join("");
      break;
    }
    case "diyas": {
      // A row of oil lamps along the bottom margin: a bowl and a flame, every few centimetres.
      const z = m * 0.4;
      const n = Math.max(3, Math.floor((w - m) / (z * 6)));
      const y = h - m * 0.38;
      const lamps: string[] = [];
      for (let i = 0; i < n; i++) {
        const x = m * 0.5 + ((i + 0.5) / n) * (w - m);
        lamps.push(
          `<path class="m" d="M${r(x - z)} ${r(y - z * 0.2)}Q${r(x)} ${r(y + z * 0.9)} ${r(x + z)} ${r(y - z * 0.2)}Q${r(x + z * 1.15)} ${r(y - z * 0.45)} ${r(x + z * 1.35)} ${r(y - z * 0.4)}Q${r(x + z * 0.6)} ${r(y - z * 0.05)} ${r(x - z)} ${r(y - z * 0.2)}Z"/>` +
            `<path class="a" d="M${r(x)} ${r(y - z * 1.35)}Q${r(x + z * 0.32)} ${r(y - z * 0.75)} ${r(x)} ${r(y - z * 0.4)}Q${r(x - z * 0.32)} ${r(y - z * 0.75)} ${r(x)} ${r(y - z * 1.35)}Z"/>`,
        );
      }
      // Small sparkles between the lamps, and a few along the top.
      const top = bands(w, h, m, 10, 3).filter((_, i) => i % 2 === 0);
      body = lamps.join("") + top.map((p) => `<path class="a" d="${sparkle(p.x, p.y, m * (0.1 + p.k * 0.1))}"/>`).join("");
      break;
    }
    case "leaves": {
      // A sprig along the top edge from one corner, and the bottom edge from the opposite one,
      // leaves held close to the stem so they stay in the margin.
      const z = m * 0.4;
      const leaf = (x: number, y: number, a: number, k: number) =>
        `<path class="${k ? "m" : "a"}" transform="rotate(${a} ${r(x)} ${r(y)})" d="M${r(x)} ${r(y)}Q${r(x + z * 0.5)} ${r(y - z * 0.45)} ${r(x + z * 1.1)} ${r(y)}Q${r(x + z * 0.5)} ${r(y + z * 0.45)} ${r(x)} ${r(y)}Z"/>`;
      const sprig = (x: number, y: number) =>
        `<path class="sm" stroke-width="${r(m * 0.03)}" d="M${r(x)} ${r(y)}Q${r(x + z * 1.8)} ${r(y + z * 0.35)} ${r(x + z * 3.6)} ${r(y + z * 0.15)}"/>` +
        [0.7, 1.6, 2.5].map((t, i) => leaf(x + z * t, y + z * 0.16, -28 + i * 4, i % 2) + leaf(x + z * t, y + z * 0.16, 24 - i * 4, (i + 1) % 2)).join("");
      const k = m * 0.38;
      body = `<g>${sprig(k, k)}</g><g transform="translate(${r(w)} ${r(h)}) scale(-1 -1)">${sprig(k, k)}</g>`;
      break;
    }
  }
  return `<svg class="ms-decor" data-decor="${id}" aria-hidden="true" viewBox="0 0 ${r(w)} ${r(h)}" preserveAspectRatio="none">${body}</svg>`;
}

/** A divider's centre motif, drawn in a 24 × 12 box at the line's colour. */
export function dividerMotif(id: DividerOrnament): string {
  switch (id) {
    case "plain":
      return "";
    case "diamond":
      return `<svg viewBox="0 0 24 12" aria-hidden="true"><path class="a" d="M12 2.5L15.5 6L12 9.5L8.5 6Z"/><path class="a" d="M5 5.2L5.8 6L5 6.8L4.2 6Z M19 5.2L19.8 6L19 6.8L18.2 6Z"/></svg>`;
    case "dots":
      return `<svg viewBox="0 0 24 12" aria-hidden="true"><circle class="a" cx="6" cy="6" r="1.3"/><circle class="a" cx="12" cy="6" r="1.8"/><circle class="a" cx="18" cy="6" r="1.3"/></svg>`;
    case "flourish":
      return `<svg viewBox="0 0 24 12" aria-hidden="true"><path class="s" stroke-width="0.9" d="M1 6C4 6 5 2.5 8 3.2C10.5 3.8 9.5 7.6 7.6 7C6.2 6.5 7.5 4.7 9 5.2C10.5 5.7 11 6 12 6C13 6 13.5 5.7 15 5.2C16.5 4.7 17.8 6.5 16.4 7C14.5 7.6 13.5 3.8 16 3.2C19 2.5 20 6 23 6"/><path class="a" d="M12 4.2L13.8 6L12 7.8L10.2 6Z"/></svg>`;
    case "star":
      return `<svg viewBox="0 0 24 12" aria-hidden="true"><path class="a" d="${sparkle(12, 6, 4.6)}"/></svg>`;
  }
}
