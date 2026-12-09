import { cleanModern } from "./clean-modern";
import { editorialWarm } from "./editorial-warm";
import { streetBold } from "./street-bold";
import type { StyleDefinition } from "./types";

export type { CompanionFont, FontFamily, StyleDefinition, TypeRole } from "./types";

export const styles: Readonly<Record<string, StyleDefinition>> = {
  [editorialWarm.id]: editorialWarm,
  [streetBold.id]: streetBold,
  [cleanModern.id]: cleanModern,
};

export function getStyle(id: string): StyleDefinition {
  const style = styles[id];
  if (!style) {
    throw new Error(`Unknown style "${id}". Known styles: ${Object.keys(styles).join(", ")}`);
  }
  return style;
}
