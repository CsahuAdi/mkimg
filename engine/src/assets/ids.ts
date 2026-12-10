/** Browser-safe: the editor app reads these too. */

/** The library id a scene asset points at: upload:<id>, stock:<provider>:<id> or generated:<id>. */
export function storeId(src: string): string | undefined {
  const m = /^(?:upload|generated|stock:[a-z]+):([a-z0-9-]+)$/.exec(src);
  return m?.[1];
}

/** True for the image node that is a page's background, which the owner picks from the page, not the canvas. */
export const isBackgroundNode = (node: { type: string; asset?: string }) => node.type === "image" && node.asset === "background";
