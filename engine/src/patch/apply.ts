// fast-json-patch is CommonJS; Node's ESM loader only sees its default export.
import jsonpatch, { type Operation } from "fast-json-patch";
import type * as z from "zod";
import { MenuDocument, Scene, type Author, type PatchOp } from "../schema";

const { applyPatch, deepClone } = jsonpatch;

export class EditRejected extends Error {
  constructor(
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "EditRejected";
  }
}

const RESERVED = [/^\/history(\/|$)/, /^\/version$/, /^\/id$/];

/**
 * Applies one edit to a menu document or scene and returns a new document.
 * The input is never mutated. The result is validated against the schema and
 * the edit is appended to `history` with its author, so undo and
 * "what did the AI change?" work the same for every kind of edit.
 */
function applyEdit<S extends z.ZodType>(schema: S, doc: z.output<S>, ops: PatchOp[], author: Author, now: Date): z.output<S> {
  if (ops.length === 0) throw new EditRejected("An edit needs at least one operation");
  for (const op of ops) {
    for (const path of [op.path, op.from].filter((p): p is string => p !== undefined)) {
      if (RESERVED.some((re) => re.test(path))) {
        throw new EditRejected(`"${path}" cannot be edited directly`);
      }
    }
  }
  let patched: unknown;
  try {
    patched = applyPatch(doc, deepClone(ops) as Operation[], true, false).newDocument;
  } catch (err) {
    throw new EditRejected(`The patch does not apply: ${(err as Error).message}`, err);
  }
  const entry = { at: now.toISOString(), author, ops };
  const withHistory = { ...(patched as object), history: [...((doc as { history?: unknown[] }).history ?? []), entry] };
  const result = schema.safeParse(withHistory);
  if (!result.success) {
    throw new EditRejected("The edit would make the document invalid", result.error.issues);
  }
  return result.data;
}

export function editMenu(menu: MenuDocument, ops: PatchOp[], author: Author, now = new Date()): MenuDocument {
  return applyEdit(MenuDocument, menu, ops, author, now);
}

export function editScene(scene: Scene, ops: PatchOp[], author: Author, now = new Date()): Scene {
  return applyEdit(Scene, scene, ops, author, now);
}

/** The patch for changing one price; `variant` picks a half/full style variant. */
export function setPriceOps(itemId: string, amount: number, variant = 0): PatchOp[] {
  return [{ op: "replace", path: `/items/${itemId}/prices/${variant}/amount`, value: amount }];
}

/**
 * Applies build-time operations (layout planner, text fitter) to a scene that no user has
 * seen yet, so nothing goes into history. Validated like any other edit.
 */
export function applySceneOps(scene: Scene, ops: PatchOp[]): Scene {
  if (ops.length === 0) return scene;
  let patched: unknown;
  try {
    patched = applyPatch(scene, deepClone(ops) as Operation[], true, false).newDocument;
  } catch (err) {
    throw new EditRejected(`The patch does not apply: ${(err as Error).message}`, err);
  }
  const result = Scene.safeParse(patched);
  if (!result.success) throw new EditRejected("The edit would make the scene invalid", result.error.issues);
  return result.data;
}
