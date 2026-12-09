import type { TypeRoleName } from "../schema";

/** A font family shipped through Fontsource, so it can be embedded in exports. */
export interface FontFamily {
  family: string;
  /** Fontsource package name without the scope, for example "fraunces". */
  pkg: string;
  weights: number[];
  fallback: string;
  /**
   * Families for other scripts, chosen to match this one, after it in the font stack. Only their
   * script's subset is embedded, so Latin text keeps this family.
   */
  companions?: CompanionFont[];
}

export interface CompanionFont {
  family: string;
  pkg: string;
  weights: number[];
  subset: "devanagari";
}

export interface TypeRole {
  font: "display" | "body";
  sizePt: number;
  weight: number;
  lineHeight: number;
  letterSpacingEm?: number;
  upper?: boolean;
  italic?: boolean;
  color?: "ink" | "accent" | "muted";
}

export interface StyleDefinition {
  id: string;
  name: string;
  description: string;
  fonts: { display: FontFamily; body: FontFamily };
  /** Taste rule: at most three colours. Muted text and rules are mixed from these. */
  palette: { paper: string; ink: string; accent: string };
  roles: Record<TypeRoleName, TypeRole>;
  list: {
    sectionTitle: TypeRole;
    itemName: TypeRole;
    itemPrice: TypeRole;
    itemDesc: TypeRole;
    /** Space between items, in pt. */
    itemGapPt: number;
    /** Space under the section title, in pt. */
    titleGapPt: number;
    priceFormat: "bare" | "symbol";
  };
  /** Veg and non-veg marks next to dish names. */
  dietMarks: boolean;
  divider: { weightPt: number; color: "rule" | "accent" };
}
