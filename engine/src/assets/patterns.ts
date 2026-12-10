/**
 * Backgrounds drawn by code: vector patterns and abstract shapes in the style's own colours. They
 * show nothing the owner sells (principle 1), cost nothing, and render the same everywhere. Each is
 * quiet enough to sit under text; the contrast check still runs over them.
 */
export const PATTERN_IDS = ["grain", "dots", "lines", "grid", "waves", "arches", "shapes"] as const;
export type PatternId = (typeof PATTERN_IDS)[number];

export const PATTERN_NAMES: Record<PatternId, string> = {
  grain: "Paper grain",
  dots: "Halftone dots",
  lines: "Fine diagonal lines",
  grid: "Grid paper",
  waves: "Waves",
  arches: "Arches",
  shapes: "Soft shapes",
};

export interface Palette {
  paper: string;
  ink: string;
  accent: string;
}

/** A pattern as an SVG document, `w` by `h` (the page's proportions), in the palette's colours. */
export function patternSvg(id: PatternId, palette: Palette, w: number, h: number): string {
  const s = Math.min(w, h);
  const t = s / 36; // one pattern step
  const { paper, ink, accent } = palette;
  const r = (v: number) => Math.round(v * 100) / 100;
  let defs = "";
  let body = "";
  switch (id) {
    case "grain":
      defs = `<filter id="n" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="${r(9 / s)}" numOctaves="3" seed="7"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="table" tableValues="0 .16"/></feComponentTransfer></filter>`;
      body = `<rect width="${w}" height="${h}" fill="${ink}" filter="url(#n)" opacity=".55"/>`;
      break;
    case "dots":
      defs = `<pattern id="p" width="${r(t)}" height="${r(t)}" patternUnits="userSpaceOnUse"><circle cx="${r(t / 2)}" cy="${r(t / 2)}" r="${r(t * 0.12)}" fill="${accent}" opacity=".28"/></pattern>`;
      body = `<rect width="${w}" height="${h}" fill="url(#p)"/>`;
      break;
    case "lines":
      defs = `<pattern id="p" width="${r(t * 0.7)}" height="${r(t * 0.7)}" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="${r(t * 0.7)}" stroke="${ink}" stroke-width="${r(t * 0.04)}" opacity=".12"/></pattern>`;
      body = `<rect width="${w}" height="${h}" fill="url(#p)"/>`;
      break;
    case "grid":
      defs = `<pattern id="p" width="${r(t)}" height="${r(t)}" patternUnits="userSpaceOnUse"><path d="M${r(t)} 0H0V${r(t)}" fill="none" stroke="${ink}" stroke-width="${r(t * 0.03)}" opacity=".13"/></pattern>`;
      body = `<rect width="${w}" height="${h}" fill="url(#p)"/>`;
      break;
    case "waves": {
      const amp = t * 0.35;
      const len = t * 2.4;
      const path = (y: number) => {
        let d = `M0 ${r(y)}`;
        for (let x = 0; x < w + len; x += len) d += ` q${r(len / 4)} ${r(-amp)} ${r(len / 2)} 0 t${r(len / 2)} 0`;
        return d;
      };
      const rows: string[] = [];
      for (let y = t; y < h + t; y += t * 1.6) rows.push(`<path d="${path(y)}" fill="none" stroke="${accent}" stroke-width="${r(t * 0.06)}" opacity=".22"/>`);
      body = rows.join("");
      break;
    }
    case "arches": {
      // Concentric arches rising from the bottom corners.
      const rings: string[] = [];
      for (let i = 1; i <= 7; i++) {
        const rad = s * 0.09 * i;
        rings.push(`<circle cx="0" cy="${h}" r="${r(rad)}" fill="none" stroke="${accent}" stroke-width="${r(t * 0.12)}" opacity="${r(0.2 - i * 0.015)}"/>`);
        rings.push(`<circle cx="${w}" cy="0" r="${r(rad * 0.8)}" fill="none" stroke="${ink}" stroke-width="${r(t * 0.08)}" opacity="${r(0.1 - i * 0.008)}"/>`);
      }
      body = rings.join("");
      break;
    }
    case "shapes": {
      // Three large soft shapes off the edges: an abstract mood, not a picture of anything.
      defs = `<filter id="b"><feGaussianBlur stdDeviation="${r(s * 0.06)}"/></filter>`;
      body =
        `<g filter="url(#b)">` +
        `<circle cx="${r(w * 0.92)}" cy="${r(h * 0.08)}" r="${r(s * 0.32)}" fill="${accent}" opacity=".13"/>` +
        `<circle cx="${r(w * 0.05)}" cy="${r(h * 0.95)}" r="${r(s * 0.38)}" fill="${accent}" opacity=".1"/>` +
        `<ellipse cx="${r(w * 0.15)}" cy="${r(h * 0.2)}" rx="${r(s * 0.18)}" ry="${r(s * 0.12)}" fill="${ink}" opacity=".06"/>` +
        `</g>`;
      break;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${r(w)}" height="${r(h)}" viewBox="0 0 ${r(w)} ${r(h)}"><defs>${defs}</defs><rect width="${r(w)}" height="${r(h)}" fill="${paper}"/>${body}</svg>`;
}

export function isPatternId(id: string): id is PatternId {
  return (PATTERN_IDS as readonly string[]).includes(id);
}

/** An SVG as a data URL, for an <img> or a CSS background. */
export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
