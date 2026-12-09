import { existsSync } from "node:fs";
import { join } from "node:path";

/** The engine's own folder, where .env and .cache live. */
export const ENGINE_ROOT = join(import.meta.dirname, "..", "..");

/** Loads engine/.env into process.env when it exists. Variables already set win. */
export function loadEnv(): void {
  const file = join(ENGINE_ROOT, ".env");
  if (existsSync(file)) process.loadEnvFile(file);
}
