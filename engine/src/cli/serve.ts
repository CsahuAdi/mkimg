import { join } from "node:path";
import { loadEnv, ENGINE_ROOT } from "../llm/env";
import { GeminiModel } from "../llm/gemini";
import { startServer } from "../server/server";

/** Starts the editor's API (and the built app, if there is one). Usage: serve [port] */
loadEnv();
const port = Number(process.argv[2] ?? process.env.PORT ?? 8787);
const hasKey = Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);
const { browser } = await startServer(port, {
  dataDir: join(ENGINE_ROOT, "data", "projects"),
  appDir: join(ENGINE_ROOT, "..", "app", "dist"),
  fixturesDir: join(ENGINE_ROOT, "fixtures"),
  ...(hasKey ? { model: new GeminiModel() } : {}),
});
console.log(`Menu studio on http://localhost:${port}${hasKey ? "" : " (no GEMINI_API_KEY: sample menus only)"}`);
process.on("SIGINT", async () => {
  await browser.close();
  process.exit(0);
});
