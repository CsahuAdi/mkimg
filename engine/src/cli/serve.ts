import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { loadEnv, ENGINE_ROOT } from "../llm/env";
import { GeminiModel } from "../llm/gemini";
import { startServer } from "../server/server";
import { CloudflareImageGenerator, FallbackImageGenerator, GeminiImageGenerator, MeteredImageGenerator, type ImageGenerator } from "../assets/generate";
import { TavilySearch } from "../brief/search";
import { stockFromEnv } from "../assets/stock";

/** Starts the editor's API (and the built app, if there is one). Usage: serve [port] */
loadEnv();
const port = Number(process.argv[2] ?? process.env.PORT ?? 8787);
// HOST=127.0.0.1 keeps it to this machine; by default it is open to the local network.
const host = process.env.HOST || undefined;
const hasKey = Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);
// Pictures are drawn by Cloudflare Workers AI (FLUX.1 schnell, a free daily allowance) first, then by
// Gemini when GEMINI_IMAGE_MODEL is set (Gemini has no free image quota).
const generators: ImageGenerator[] = [
  ...(process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_API_TOKEN ? [new CloudflareImageGenerator(process.env.CLOUDFLARE_ACCOUNT_ID.trim(), process.env.CLOUDFLARE_API_TOKEN.trim())] : []),
  ...(hasKey && process.env.GEMINI_IMAGE_MODEL ? [new GeminiImageGenerator((process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY)!)] : []),
];
const { browser } = await startServer(port, {
  dataDir: join(ENGINE_ROOT, "data", "projects"),
  appDir: join(ENGINE_ROOT, "..", "app", "dist"),
  fixturesDir: join(ENGINE_ROOT, "fixtures"),
  assetsDir: join(ENGINE_ROOT, "data", "assets"),
  ...(host ? { host } : {}),
  // Facts the owner asks for but does not give (a chart of public figures) are looked up on the web.
  ...(process.env.TAVILY_API_KEY ? { search: new TavilySearch(process.env.TAVILY_API_KEY) } : {}),
  ...(hasKey ? { model: new GeminiModel() } : {}),
  // Every new design opens with a stock photo: Pexels and Pixabay with their keys, and Openverse, which needs none.
  stock: stockFromEnv(process.env),
  // Counted per day (kept in data/), so the editor can say how many pictures are left on the free allowance.
  ...(generators.length ? { imageGenerator: new MeteredImageGenerator(generators.length === 1 ? generators[0]! : new FallbackImageGenerator(generators), join(ENGINE_ROOT, "data", "generation.json")) } : {}),
});
console.log(`Menu studio on http://localhost:${port}${hasKey ? "" : " (no GEMINI_API_KEY: sample menus only)"}${process.env.TAVILY_API_KEY ? "" : " (no TAVILY_API_KEY: no web search)"}`);
// The addresses other devices on the network use (not Docker's or other virtual bridges).
if (!host || host === "0.0.0.0" || host === "::") {
  const lan = Object.entries(networkInterfaces())
    .filter(([name]) => !/^(docker|br-|veth|virbr|lo)/.test(name))
    .flatMap(([, addrs]) => addrs ?? [])
    .filter((a) => a.family === "IPv4" && !a.internal)
    .map((a) => `http://${a.address}:${port}`);
  if (lan.length) console.log(`On your network: ${lan.join(", ")}`);
}
process.on("SIGINT", async () => {
  await browser.close();
  process.exit(0);
});
