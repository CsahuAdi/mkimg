import { join } from "node:path";
import { loadEnv, ENGINE_ROOT } from "../llm/env";
import { GeminiModel } from "../llm/gemini";
import { startServer } from "../server/server";
import { GeminiImageGenerator } from "../assets/generate";

/** Starts the editor's API (and the built app, if there is one). Usage: serve [port] */
loadEnv();
const port = Number(process.argv[2] ?? process.env.PORT ?? 8787);
const hasKey = Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);
const { browser } = await startServer(port, {
  dataDir: join(ENGINE_ROOT, "data", "projects"),
  appDir: join(ENGINE_ROOT, "..", "app", "dist"),
  fixturesDir: join(ENGINE_ROOT, "fixtures"),
  assetsDir: join(ENGINE_ROOT, "data", "assets"),
  ...(hasKey ? { model: new GeminiModel() } : {}),
  // Image backgrounds need image quota, which the free tier does not have; set GEMINI_IMAGE_MODEL to turn them on.
  ...(hasKey && process.env.GEMINI_IMAGE_MODEL ? { imageGenerator: new GeminiImageGenerator((process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY)!) } : {}),
});
console.log(`Menu studio on http://localhost:${port}${hasKey ? "" : " (no GEMINI_API_KEY: sample menus only)"}`);
process.on("SIGINT", async () => {
  await browser.close();
  process.exit(0);
});
