import * as z from "zod";

/** The JSON Schema keywords Gemini's responseJsonSchema accepts; anything else is dropped. */
const ALLOWED = new Set([
  "$id", "$defs", "$ref", "$anchor", "type", "format", "title", "description", "enum", "items", "prefixItems",
  "minItems", "maxItems", "minimum", "maximum", "anyOf", "oneOf", "properties", "additionalProperties", "required", "propertyOrdering",
]);

/**
 * A Zod schema as the JSON Schema subset Gemini supports. `const` (Zod's literals) becomes a
 * one-value enum; unsupported keywords go; properties keep their declared order, so the model
 * writes fields in the order the schema reads best. The response is still checked with Zod.
 */
export function geminiSchema(schema: z.ZodType): unknown {
  return clean(z.toJSONSchema(schema, { io: "output" }));
}

function clean(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(clean);
  if (!node || typeof node !== "object") return node;
  const src = node as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(src)) {
    if (key === "const") {
      out.enum = [value];
      if (!("type" in src)) out.type = typeof value === "number" ? "number" : typeof value === "boolean" ? "boolean" : "string";
      continue;
    }
    if (key === "exclusiveMinimum" && !("minimum" in src)) {
      out.minimum = value;
      continue;
    }
    if (key === "exclusiveMaximum" && !("maximum" in src)) {
      out.maximum = value;
      continue;
    }
    if (!ALLOWED.has(key)) continue;
    if (key === "properties" || key === "$defs") {
      out[key] = Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, clean(v)]));
      if (key === "properties") out.propertyOrdering = Object.keys(value as object);
      continue;
    }
    out[key] = clean(value);
  }
  return out;
}
