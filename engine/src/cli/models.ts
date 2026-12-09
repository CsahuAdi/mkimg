import { loadEnv } from "../llm/env";
import { chainsFromEnv, GeminiModel, idFromName } from "../llm/gemini";
import { FREE_TIER } from "../llm/limits";
import { isCredentialsError, SIGN_IN_HELP } from "../llm/model";

/**
 * Shows which free-tier models this key can use, the API id each name maps to, today's usage, and
 * the chain each step tries. Makes no generate calls, so it spends no quota.
 */
loadEnv();
if (!process.env.GEMINI_API_KEY && !process.env.GOOGLE_API_KEY) {
  console.error(SIGN_IN_HELP);
  process.exit(1);
}
const model = new GeminiModel();
let ids: Map<string, string>;
try {
  ids = await model.modelIds();
} catch (err) {
  if (isCredentialsError(err)) {
    console.error(SIGN_IN_HELP);
    process.exit(1);
  }
  throw err;
}
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
console.log("Free-tier text models (ratelimits.md):");
for (const [name, l] of Object.entries(FREE_TIER)) {
  const id = ids.get(norm(name));
  const used = model.limiter.usedToday(name);
  console.log(`  ${name.padEnd(24)} ${(id ?? `not listed (would try ${idFromName(name)})`).padEnd(34)} ${l.rpm}/min, ${used}/${l.rpd} today`);
}
console.log("\nChains (first model with quota left answers):");
for (const [task, chain] of Object.entries(chainsFromEnv())) console.log(`  ${task.padEnd(9)} ${chain.join(" → ")}`);
if (ids.size === 0) console.log("\nThe model list could not be read; names map to ids by pattern.");
