import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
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
        // schnell takes only a prompt and steps (it refuses a seed); each call draws afresh.
        body: JSON.stringify({ prompt: prompt.slice(0, 2048), steps: 8 }),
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
    // A few objects up close come out clean; wide rooms full of furniture come out warped.
    "A close, simple still life of a few well-made objects, shallow depth of field, soft natural light, sharp focus, uncluttered, with calm areas where text could sit beside it.",
    `Colours that sit well with ${palette.accent} and ${palette.paper}.`,
    "Every surface plain and unlabelled: blank covers, blank bottles, no pictures, posters or framed photos.",
    "It must contain no people, faces, hands, text, letters, numbers, signs, logos or watermarks, and no plated food.",
    ...(avoid.length ? [`Avoid: ${avoid.join("; ")}.`] : []),
  ].join(" ");
}

/** How much of today's image allowance is used, as the editor shows it. */
export interface GenerationUsage {
  /** Pictures drawn today (UTC). */
  used: number;
  /** About how many the free allowance gives a day. */
  perDay: number;
  /** The image model said today's allowance is used up: nothing more is asked of it until tomorrow. */
  exhausted: boolean;
  /** When the allowance comes back: midnight UTC. */
  resetsAt: string;
}

const utcDay = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Counts the pictures drawn each day, kept in a small file so a restart does not forget, and stops
 * asking the image model once it says the day's allowance is used up, until the next UTC day.
 */
export class MeteredImageGenerator implements ImageGenerator {
  private state?: { day: string; used: number; exhausted: boolean };

  constructor(
    readonly inner: ImageGenerator,
    private readonly file: string | undefined,
    /** Cloudflare's free 10,000 neurons a day buy about 100 FLUX.1 schnell pictures at 1024 × 1024 and 8 steps. */
    readonly perDay = 100,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private async load(): Promise<{ day: string; used: number; exhausted: boolean }> {
    const day = utcDay(this.now());
    if (this.state?.day === day) return this.state;
    let saved: { day?: string; used?: number; exhausted?: boolean } = {};
    if (this.file) saved = JSON.parse(await readFile(this.file, "utf8").catch(() => "{}")) as typeof saved;
    this.state = saved.day === day ? { day, used: saved.used ?? 0, exhausted: Boolean(saved.exhausted) } : { day, used: 0, exhausted: false };
    return this.state;
  }

  private async save(): Promise<void> {
    if (!this.file || !this.state) return;
    await mkdir(dirname(this.file), { recursive: true });
    await writeFile(this.file, JSON.stringify(this.state));
  }

  async usage(): Promise<GenerationUsage> {
    const s = await this.load();
    const next = new Date(`${s.day}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    return { used: s.used, perDay: this.perDay, exhausted: s.exhausted, resetsAt: next.toISOString() };
  }

  async generate(prompt: string, aspect: Parameters<ImageGenerator["generate"]>[1]) {
    const s = await this.load();
    if (s.exhausted) throw new AssetError("Today's free image allowance is used up; it comes back at midnight UTC", 429);
    try {
      const image = await this.inner.generate(prompt, aspect);
      s.used++;
      await this.save();
      return image;
    } catch (err) {
      if (err instanceof AssetError && err.status === 429) {
        s.exhausted = true;
        await this.save();
      }
      throw err;
    }
  }
}
