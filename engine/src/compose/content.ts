import type { MenuDocument } from "../schema";

/** How much room a section needs, estimated before any layout: what the planner balances columns with. */
export interface SectionSummary {
  id: string;
  name: string;
  /** Dishes that will be printed (available ones). */
  dishes: number;
  /** Printed lines: heading, dishes, descriptions and add-on lines. */
  lines: number;
  /** Characters in the widest dish line, name plus prices. */
  widestLine: number;
  hasVariants: boolean;
  hasDescriptions: boolean;
}

export function summarizeSections(menu: MenuDocument): SectionSummary[] {
  return menu.sectionOrder.map((id) => {
    const section = menu.sections[id]!;
    const items = section.order.map((itemId) => menu.items[itemId]!).filter((item) => item.available);
    let lines = section.untitled ? 0 : 1;
    let widest = 0;
    for (const item of items) {
      const prices = item.prices.map((p) => `${p.label ?? ""} ${p.amount}`.trim()).join(" / ");
      widest = Math.max(widest, item.name.length + 3 + prices.length);
      lines += 1;
      // Descriptions wrap at about 45 characters in a typical column.
      if (item.desc) lines += Math.ceil(item.desc.length / 45);
      if (item.addons.length) lines += 1;
    }
    return {
      id,
      name: section.untitled ? "(no heading)" : section.name,
      dishes: items.length,
      lines,
      widestLine: widest,
      hasVariants: items.some((i) => i.prices.length > 1),
      hasDescriptions: items.some((i) => Boolean(i.desc)),
    };
  });
}

/** Splits a grid's columns between content columns, giving wider content (price variants) more room. */
export function splitColumns(totalCols: number, widths: number[]): [number, number][] {
  const n = widths.length;
  if (n === 1) return [[1, totalCols]];
  const even = Math.floor(totalCols / n);
  const spans = widths.map(() => even);
  let spare = totalCols - even * n;
  // Two columns: lean 7/5 when one column's lines are clearly wider.
  if (n === 2 && spare === 0 && totalCols >= 10) {
    const [a, b] = widths as [number, number];
    if (a > b * 1.2) {
      spans[0]! += 1;
      spans[1]! -= 1;
    } else if (b > a * 1.2) {
      spans[0]! -= 1;
      spans[1]! += 1;
    }
  }
  for (let i = 0; spare > 0; i = (i + 1) % n, spare--) spans[i]! += 1;
  const result: [number, number][] = [];
  let start = 1;
  for (const span of spans) {
    result.push([start, start + span - 1]);
    start += span;
  }
  return result;
}
