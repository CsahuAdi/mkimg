import { GoogleGenAI } from "@google/genai";
import { AssetError, type AssetRecord, type AssetStore } from "./store";

/**
 * Background images from an image model, when one is set up. Principle 1: backgrounds, textures and
 * abstract moods only. Prompts that ask for food, products, people or words are refused before any
 * request, and every prompt is wrapped to forbid them; what comes back is stored as generated.
 */
export interface ImageGenerator {
  generate(prompt: string, aspect: "1:1" | "4:5" | "9:16" | "16:9" | "3:4"): Promise<{ data: Uint8Array; mime: string }>;
}

/** Things a generated image must never show: they would pass as the owner's own, or garble words. */
const FORBIDDEN =
  /\b(food|dish(es)?|meal|plate|curry|biryani|pizza|burger|cake|dessert|drink|coffee|tea|cocktail|product|bottle|package|logo|brand|text|words?|letters?|numbers?|price|menu|sign|person|people|man|woman|child|kid|face|portrait|hands?|chef|model|customer|shop front|storefront|restaurant interior)\b/i;

export function checkPrompt(prompt: string): string | undefined {
  const hit = FORBIDDEN.exec(prompt);
  if (hit) return `Generated images are backgrounds and textures only, so "${hit[0]}" cannot be drawn. For real food, products or people, upload a photo or search stock.`;
  if (prompt.trim().length < 3) return "Describe the background: a mood, colours or a texture";
  return undefined;
}

export function wrapPrompt(prompt: string, palette: { paper: string; ink: string; accent: string }): string {
  return [
    `An abstract background image for a printed design: ${prompt.trim()}.`,
    `Colours close to ${palette.paper} (most of the image), ${palette.accent} and ${palette.ink}.`,
    "Soft, quiet and low in detail, so text can sit on top of it.",
    "It must contain no text, letters, numbers, logos, people, faces, hands, animals, food, drinks or products.",
  ].join(" ");
}

export class GeminiImageGenerator implements ImageGenerator {
  private readonly client: GoogleGenAI;
  constructor(
    apiKey: string,
    readonly model = process.env.GEMINI_IMAGE_MODEL ?? "gemini-3.1-flash-image",
  ) {
    this.client = new GoogleGenAI({ apiKey, httpOptions: { timeout: 120_000, retryOptions: { attempts: 1 } } });
  }

  async generate(prompt: string, aspect: Parameters<ImageGenerator["generate"]>[1]) {
    let response;
    try {
      response = await this.client.models.generateContent({
        model: this.model,
        contents: prompt,
        config: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: aspect } },
      });
    } catch (err) {
      const message = (err as Error).message ?? "";
      if (/quota|RESOURCE_EXHAUSTED|429/i.test(message)) {
        throw new AssetError("This API key has no image-generation quota (the free tier allows none). Code-drawn patterns still work; image backgrounds need a paid key.", 429);
      }
      throw new AssetError(`Image generation failed: ${message.slice(0, 200)}`, 502);
    }
    const part = response.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
    if (!part?.inlineData?.data) throw new AssetError("The image model returned no image; try another description");
    return { data: new Uint8Array(Buffer.from(part.inlineData.data, "base64")), mime: part.inlineData.mimeType ?? "image/png" };
  }
}

/** Checks, generates and stores a background. */
export async function generateBackground(
  store: AssetStore,
  generator: ImageGenerator,
  prompt: string,
  palette: { paper: string; ink: string; accent: string },
  aspect: Parameters<ImageGenerator["generate"]>[1],
): Promise<AssetRecord> {
  const refused = checkPrompt(prompt);
  if (refused) throw new AssetError(refused);
  const { data } = await generator.generate(wrapPrompt(prompt, palette), aspect);
  return store.put(data, { source: "generated", licence: "generated", title: prompt.trim().slice(0, 200) });
}

/**
 * Cloudflare Workers AI: FLUX.1 schnell, on the account's free daily allowance. It draws a square
 * 1024 px JPEG; the design crops it to each slot. https://developers.cloudflare.com/workers-ai/models/flux-1-schnell/
 */
export class CloudflareImageGenerator implements ImageGenerator {
  constructor(
    private readonly accountId: string,
    private readonly token: string,
    readonly model = "@cf/black-forest-labs/flux-1-schnell",
    private readonly get: typeof fetch = fetch,
  ) {}

  async generate(prompt: string, _aspect?: Parameters<ImageGenerator["generate"]>[1]) {
    let res: Response;
    try {
      res = await this.get(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(this.accountId)}/ai/run/${this.model}`, {
        method: "POST",
        headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
        body: JSON.stringify({ prompt: prompt.slice(0, 2048), steps: 8, seed: Math.floor(Math.random() * 1_000_000) + 1 }),
        signal: AbortSignal.timeout(120_000),
      });
    } catch (err) {
      throw new AssetError(`Image generation failed: ${(err as Error).message.slice(0, 200)}`, 502);
    }
    const body = (await res.json().catch(() => ({}))) as { result?: { image?: string }; errors?: { message?: string }[] };
    if (res.status === 429 || /neuron|quota|limit/i.test(body.errors?.[0]?.message ?? "")) {
      throw new AssetError("Today's free Cloudflare image allowance is used up; it resets at midnight UTC", 429);
    }
    if (!res.ok || !body.result?.image) throw new AssetError(`Image generation failed (${res.status}): ${(body.errors?.[0]?.message ?? "no image").slice(0, 200)}`, 502);
    return { data: new Uint8Array(Buffer.from(body.result.image, "base64")), mime: "image/jpeg" };
  }
}

/** Generators tried in order: the next one runs when one is out of quota or failing. */
export class FallbackImageGenerator implements ImageGenerator {
  constructor(readonly generators: ImageGenerator[]) {}
  async generate(prompt: string, aspect: Parameters<ImageGenerator["generate"]>[1]) {
    let last: unknown;
    for (const g of this.generators) {
      try {
        return await g.generate(prompt, aspect);
      } catch (err) {
        last = err;
      }
    }
    throw last ?? new AssetError("No image model is set up", 503);
  }
}

/**
 * Principle 1 for pictures: a scene or objects that set the mood are fine; the owner's own dishes and
 * products, plated food, people and words are not, since they would pass as the owner's or garble.
 */
const NEVER_DRAWN =
  /\b(person|people|man|men|woman|women|girl|boy|child|children|kid|baby|face|faces|portrait|hands?|chef|waiter|customer|model|crowd|text|words?|letters?|numbers?|logo|brand|sign|signage|menu|price|label|plate|plated|platter|served|serving|dish|dishes|meal|thali)\b/i;

export function checkScenePrompt(subject: string, ownItems: string[] = []): string | undefined {
  const hit = NEVER_DRAWN.exec(subject);
  if (hit) return `Generated pictures show scenes and objects, never "${hit[0]}": people and words come out wrong, and plated food would pass as yours. Upload a photo or use stock for that.`;
  const lower = ` ${subject.toLowerCase()} `;
  const own = ownItems.find((name) => name.trim().length > 2 && lower.includes(` ${name.toLowerCase().trim()} `));
  if (own) return `A generated "${own}" would pass as yours; generated pictures show the mood (a place, a season, ingredients), not what you sell. Upload a photo of it instead.`;
  if (subject.trim().length < 3) return "Describe what the picture should show";
  return undefined;
}

export function wrapScenePrompt(subject: string, palette: { paper: string; ink: string; accent: string }, avoid: string[] = []): string {
  return [
    `A photograph of ${subject.trim()}, for a small business's printed poster.`,
    "Realistic, natural light, sharp, uncluttered, with calm areas where text could sit beside it.",
    `Colours that sit well with ${palette.accent} and ${palette.paper}.`,
    "It must contain no people, faces, hands, text, letters, numbers, signs, logos or watermarks, and no plated food.",
    ...(avoid.length ? [`Avoid: ${avoid.join("; ")}.`] : []),
  ].join(" ");
}
