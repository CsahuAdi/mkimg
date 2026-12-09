import type { MenuDocument } from "../schema";

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ESCAPES[ch]!);
}

/** Rounds to 3 decimals so the CSS stays stable across platforms. */
export function num(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

/** Resolves a "content:/..." (or "menu:/...") binding (a JSON Pointer) against the menu document. */
export function resolveBinding(menu: MenuDocument, binding: string): unknown {
  const pointer = binding.replace(/^(content|menu):/, "");
  if (pointer === "" || pointer === "/") return menu;
  let current: unknown = menu;
  for (const raw of pointer.slice(1).split("/")) {
    const key = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

const SYMBOLS: Record<string, string> = { INR: "₹", USD: "$", EUR: "€", GBP: "£", AED: "AED ", SGD: "S$" };

export function formatAmount(amount: number, currency: string, format: "bare" | "symbol"): string {
  const locale = currency === "INR" ? "en-IN" : "en-GB";
  const digits = Number.isInteger(amount) ? 0 : 2;
  const text = new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(amount);
  if (format === "bare") return text;
  return `${SYMBOLS[currency] ?? `${currency} `}${text}`;
}

export function currencySymbol(currency: string): string {
  return (SYMBOLS[currency] ?? currency).trim();
}
