import type { BriefDraft } from "../src/brief/schema";
import { toBrief } from "../src/brief/parser";
import type { Brief } from "../src/brief/schema";

export const INPUT = `A4 menu please, cosy and warm.

Corner Cafe

Coffee
Espresso 140
Cappuccino (regular/large) 190/230
Cold Brew 220 - sold out

Bakes
Croissant 150
Brownie 160 add ice cream +60

All prices include tax.`;

export function draft(over: Partial<BriefDraft> = {}): BriefDraft {
  return {
    kind: "menu",
    businessName: "Corner Cafe",
    tagline: null,
    currency: "INR",
    sections: [
      {
        name: "Coffee",
        items: [
          dish("Espresso", [{ label: null, amount: 140 }]),
          dish("Cappuccino", [
            { label: "regular", amount: 190 },
            { label: "large", amount: 230 },
          ]),
          { ...dish("Cold Brew", [{ label: null, amount: 220 }]), available: false },
        ],
      },
      {
        name: "Bakes",
        items: [dish("Croissant", [{ label: null, amount: 150 }]), { ...dish("Brownie", [{ label: null, amount: 160 }]), addons: [{ name: "ice cream", amount: 60 }] }],
      },
    ],
    notes: ["All prices include tax."],
    blocks: [],
    formats: ["a4"],
    tone: ["cosy", "warm"],
    style: "editorial-warm",
    accentColor: null,
    menuUrl: null,
    picture: null,
    writeDescriptions: false,
    research: [],
    questions: [],
    assumptions: [],
    ...over,
  };
}

export function dish(name: string, prices: BriefDraft["sections"][number]["items"][number]["prices"]): BriefDraft["sections"][number]["items"][number] {
  return { name, prices, diet: null, description: null, addons: [], available: true };
}


export function brief(over: Partial<BriefDraft> = {}): Brief {
  const result = toBrief(draft(over));
  if (!result.ok) throw new Error(result.errors.join("; "));
  return result.value;
}
