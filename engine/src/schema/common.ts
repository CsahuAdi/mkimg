import * as z from "zod";

/** IDs are map keys and JSON Patch path segments, so they stay short and path-safe. */
export const Id = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/, "IDs use letters, digits, _ and -, at most 64 characters");

export const HexColor = z.string().regex(/^#[0-9A-Fa-f]{6}$/, "Colours are 6-digit hex, like #B5462E");

export const Author = z.enum(["user", "ai", "checker"]);
export type Author = z.infer<typeof Author>;

export const PatchOp = z.object({
  op: z.enum(["add", "remove", "replace", "move", "copy", "test"]),
  path: z.string(),
  from: z.string().optional(),
  value: z.unknown().optional(),
});
export type PatchOp = z.infer<typeof PatchOp>;

/** One edit: an ordered list of RFC 6902 operations and who made them. */
export const HistoryEntry = z.object({
  at: z.iso.datetime(),
  author: Author,
  ops: z.array(PatchOp).min(1),
});
export type HistoryEntry = z.infer<typeof HistoryEntry>;
