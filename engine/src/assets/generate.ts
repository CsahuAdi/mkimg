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
