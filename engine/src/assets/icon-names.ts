/**
 * The icons a design may carry: a curated set from Lucide (ISC licence), drawn as vectors in the
 * style's accent colour. Names only here, so the content schema stays light; the drawings are in icons.ts.
 */
export const ICON_NAMES = [
  "calendar", "calendar-days", "clock", "timer", "map-pin", "phone", "smartphone", "mail", "globe", "link", "arrow-right", "ticket",
  "music", "mic", "party-popper", "camera", "palette", "lamp", "lightbulb", "flame", "star", "heart", "gift", "medal", "trophy",
  "utensils", "chef-hat", "hand-platter", "coffee", "cup-soda", "wine", "beer", "milk", "cake-slice", "cookie", "candy", "ice-cream-cone",
  "croissant", "sandwich", "soup", "salad", "pizza", "drumstick", "beef", "fish", "egg", "apple", "carrot", "wheat", "leaf",
  "percent", "badge-percent", "tag", "shopping-bag", "shopping-cart", "banknote", "wallet", "credit-card", "piggy-bank", "store",
  "scissors", "gem", "shirt", "dumbbell", "heart-pulse", "stethoscope", "pill", "syringe", "accessibility", "baby", "paw-print",
  "graduation-cap", "book-open", "school", "users", "user", "chart-column", "info", "check", "circle-check",
  "sun", "sun-medium", "solar-panel", "zap", "battery-charging", "wind", "droplet", "recycle", "tree-pine", "factory",
  "truck", "car", "bike", "bus", "train-front", "plane", "house", "building", "landmark", "hospital", "wifi",
] as const;
export type IconName = (typeof ICON_NAMES)[number];

/** What a block or section shows: a named icon, "none" (the owner turned it off), or absent (chosen by rule). */
export type IconChoice = IconName | "none";

const MONTHS = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b|\b\d{1,2}(st|nd|rd|th)\b|\b\d{4}-\d{2}-\d{2}\b|\b(today|tomorrow|tonight|this (sunday|monday|tuesday|wednesday|thursday|friday|saturday|weekend))\b/i;
const TIME = /\b\d{1,2}(:\d{2})?\s*(am|pm)\b|\b\d{1,2}:\d{2}\b/i;
const PHONE = /(\+91[\s-]?)?\b\d{5}[\s-]?\d{5}\b|\b\d{3}[\s-]\d{3}[\s-]\d{4}\b/;
const EMAIL = /\b[\w.+-]+@[\w-]+\.[\w.]+\b/;
const WEB = /\bwww\.|https?:\/\/|\b[\w-]+\.(com|in|org|net|co)\b/i;

/** Figures: an icon only when the label says plainly what it counts. */
const STAT_ICONS: [RegExp, IconName][] = [
  [/\b(students?|pupils?|candidates?|appeared|enrolled)\b/i, "graduation-cap"],
  [/\b(pass(ed)?|success|cleared|completed)\b/i, "circle-check"],
  [/\b(toppers?|ranks?|awards?|winners?|medals?)\b/i, "trophy"],
  [/\b(solar)\b/i, "sun"],
  [/\b(wind)\b/i, "wind"],
  [/\b(energy|power|electricity|capacity|mw|gw)\b/i, "zap"],
  [/\b(doses?|vaccin\w*|jabs?)\b/i, "syringe"],
  [/\b(patients?|clinics?|doctors?|health)\b/i, "stethoscope"],
  [/\b(trees?|saplings?|green)\b/i, "tree-pine"],
  [/\b(water|litres?|liters?)\b/i, "droplet"],
  [/\b(sales?|orders?|revenue|turnover|sold)\b/i, "shopping-bag"],
  [/\b(customers?|visitors?|members?|people|families|guests?|volunteers?)\b/i, "users"],
  [/\b(meals?|plates?|served)\b/i, "utensils"],
  [/\b(years?|since)\b/i, "calendar"],
  [/\b(deliver\w*|shipments?)\b/i, "truck"],
];

/** Sections: an icon from the name, offered to the owner (lists carry none unless they choose one). */
const SECTION_ICONS: [RegExp, IconName][] = [
  [/\b(coffee|chai|tea|espresso)\b/i, "coffee"],
  [/\b(desserts?|sweets?|mithai|cakes?)\b/i, "cake-slice"],
  [/\b(drinks?|beverages?|juices?|shakes?|coolers?|mocktails?)\b/i, "cup-soda"],
  [/\b(wines?|cocktails?|bar)\b/i, "wine"],
  [/\b(beers?)\b/i, "beer"],
  [/\b(bakes?|bakery|breads?|pastr(y|ies))\b/i, "croissant"],
  [/\b(pizzas?)\b/i, "pizza"],
  [/\b(soups?)\b/i, "soup"],
  [/\b(salads?)\b/i, "salad"],
  [/\b(sandwich(es)?|burgers?|wraps?)\b/i, "sandwich"],
  [/\b(ice creams?|kulfi|gelato)\b/i, "ice-cream-cone"],
  [/\b(seafood|fish)\b/i, "fish"],
  [/\b(breakfast|eggs?)\b/i, "egg"],
  [/\b(starters?|snacks?|mains?|curr(y|ies)|thalis?|specials?)\b/i, "utensils"],
  [/\b(hair|cuts?|styling)\b/i, "scissors"],
  [/\b(nails?|hands?\s*&\s*feet|manicure|pedicure)\b/i, "gem"],
  [/\b(skin|facials?|spa|waxing)\b/i, "heart"],
  [/\b(gym|fitness|training)\b/i, "dumbbell"],
];

type IconBlock = { type: string; text?: string; role?: string; icon?: IconChoice | undefined };

/** The icon a block shows: the owner's choice, else one by rule for dates, places, contact lines and clear figures. */
export function blockIcon(block: IconBlock): IconName | undefined {
  if (block.icon === "none") return undefined;
  if (block.icon) return block.icon;
  return ruleIcon(block);
}

export function ruleIcon(block: IconBlock): IconName | undefined {
  const text = block.text ?? "";
  switch (block.type) {
    case "when":
      return MONTHS.test(text) || !TIME.test(text) ? "calendar" : "clock";
    case "place":
      return "map-pin";
    case "cta":
      if (PHONE.test(text) || /\b(call|ring)\b/i.test(text)) return "phone";
      if (/\bwhatsapp\b/i.test(text)) return "smartphone";
      if (/\b(order|shop|buy)\b/i.test(text)) return "shopping-bag";
      if (/\b(visit|find us|come)\b/i.test(text)) return "map-pin";
      if (WEB.test(text)) return "globe";
      return undefined;
    case "text":
      if (block.role !== "body") return undefined;
      if (PHONE.test(text)) return "phone";
      if (EMAIL.test(text)) return "mail";
      if (WEB.test(text)) return "globe";
      if (TIME.test(text)) return "clock";
      return undefined;
    case "stat":
      return STAT_ICONS.find(([re]) => re.test(text))?.[1];
    default:
      return undefined;
  }
}

/** An icon a section's name suggests, for the owner to turn on. */
export function sectionIconFor(name: string): IconName | undefined {
  return SECTION_ICONS.find(([re]) => re.test(name))?.[1];
}
