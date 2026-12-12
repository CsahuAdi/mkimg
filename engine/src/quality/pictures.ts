import * as z from "zod";
import type { RequestImage, StructuredModel } from "../llm/model";

/**
 * The model looks at the pictures before one goes in: stock is a gamble and a generated picture can
 * come out wrong, so neither is used unseen. It judges what each shows, whether it suits the design,
 * and whether it breaks a rule (people, words, the owner's own products).
 */
export const PICTURE_PROBLEMS = ["people", "text-or-logo", "owner-product", "off-topic", "poor-quality", "dark-or-dull", "unsettling", "watermark", "distorted"] as const;

export const PictureReviewOutput = z.object({
  pictures: z.array(
    z.object({
      n: z.int().describe("The picture's number, from 1, in the order given"),
      shows: z.string().describe("What the picture shows, in a few plain words"),
      problems: z.array(z.enum(PICTURE_PROBLEMS)).describe("Every rule it breaks; empty when none"),
      fit: z.int().min(1).max(5).describe("How well it suits this design: 5 a designer would pick it, 3 acceptable, 1 wrong"),
    }),
  ),
});
export type PictureReviewOutput = z.infer<typeof PictureReviewOutput>;

export const PICTURE_SYSTEM = `You are the picture editor for a small business's printed and social designs. You see candidate pictures for the design's photo and choose which may be used.

For each picture, say what it shows, list the problems it has, and rate how well it suits the design from 1 to 5.

Problems
- people: any person, face, hand or body part, even small or blurred. A person would pass as the owner's staff or customers.
- text-or-logo: readable words, letters, numbers, signs, brand names or logos.
- watermark: a stock watermark or photographer's mark.
- owner-product: it shows one of the owner's own products or plated dishes in a way a customer would take as theirs.
- off-topic: it does not show what was asked for, or does not suit the business or occasion.
- poor-quality: blurry, noisy, badly lit, tilted, snapshot-like, or low resolution.
- dark-or-dull: too dark or muddy to print well.
- unsettling: anything sad, violent, dirty, medical in a frightening way, or otherwise wrong for a shop's poster.
- distorted: the warped shapes, melted objects or impossible details of a generated image.

Fit
- 5: a designer would choose it: on topic, attractive, clean, with a clear subject.
- 3: acceptable: on topic and clean, but plain.
- 1 or 2: wrong for this design.

Judge only what you can see. Be strict: a design with no photo is better than one with a bad photo.`;

export interface PictureContext {
  /** What the design is: "an event poster", "a menu". */
  kind: string;
  name: string;
  headline?: string;
  /** What the photo was meant to show. */
  subject: string;
  /** A few of the owner's own products, so a picture of one can be caught. */
  products: string[];
}

export interface PictureVerdict {
  n: number;
  shows: string;
  problems: (typeof PICTURE_PROBLEMS)[number][];
  fit: number;
  usable: boolean;
}

/** Pictures numbered in the order given; usable ones have no problem and a fit of 3 or more. */
export async function reviewPictures(model: StructuredModel, images: RequestImage[], context: PictureContext): Promise<PictureVerdict[]> {
  if (!images.length) return [];
  const result = await model.generate({
    task: "critique",
    system: PICTURE_SYSTEM,
    user: pictureRequest(images.length, context),
    schema: PictureReviewOutput,
    images,
    effort: "low",
  });
  const byN = new Map(result.output.pictures.map((p) => [p.n, p]));
  return images.map((_, i) => {
    const p = byN.get(i + 1);
    // A picture the model did not judge is not used unseen.
    if (!p) return { n: i + 1, shows: "", problems: ["off-topic"], fit: 1, usable: false };
    return { ...p, usable: p.problems.length === 0 && p.fit >= 3 };
  });
}

export function pictureRequest(count: number, c: PictureContext): string {
  return `The design: ${c.kind} for ${c.name}${c.headline && c.headline !== c.name ? `, headed "${c.headline}"` : ""}.
The photo should show: ${c.subject}.
${c.products.length ? `What the owner sells, which no picture may pass as: ${c.products.join(", ")}.` : ""}

There ${count === 1 ? "is 1 picture" : `are ${count} pictures`}, numbered 1 to ${count} in the order given. Judge each one.`;
}

/** The best usable picture, by fit and then by the order given (which is the ranking by fit to the slot). */
export function bestVerdict(verdicts: PictureVerdict[]): PictureVerdict | undefined {
  return verdicts.filter((v) => v.usable).sort((a, b) => b.fit - a.fit || a.n - b.n)[0];
}
