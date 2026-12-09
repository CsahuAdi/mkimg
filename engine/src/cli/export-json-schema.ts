/**
 * Writes JSON Schemas for the menu document and the scene, generated from the
 * Zod schemas. The LLM's structured output and API payloads validate against these.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as z from "zod";
import { MenuDocument, Scene } from "../schema";

const outDir = join(resolve(dirname(fileURLToPath(import.meta.url)), "../.."), "json-schema");
await mkdir(outDir, { recursive: true });
for (const [name, schema] of [
  ["menu-document", MenuDocument],
  ["scene", Scene],
] as const) {
  const file = join(outDir, `${name}.schema.json`);
  await writeFile(file, JSON.stringify(z.toJSONSchema(schema, { io: "input" }), null, 2));
  console.log(`wrote ${file}`);
}
