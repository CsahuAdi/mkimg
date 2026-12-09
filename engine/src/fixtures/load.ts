import { readdir, readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { MenuDocument, Scene } from "../schema";

export interface LoadedScene {
  file: string;
  menu: MenuDocument;
  scene: Scene;
}

async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await readFile(file, "utf8"));
}

export async function loadMenu(file: string): Promise<MenuDocument> {
  const parsed = MenuDocument.safeParse(await readJson(file));
  if (!parsed.success) throw new Error(`${file} is not a valid menu document:\n${formatIssues(parsed.error.issues)}`);
  return parsed.data;
}

/** Loads a scene and the menu.json next to it. */
export async function loadScene(file: string): Promise<LoadedScene> {
  const parsed = Scene.safeParse(await readJson(file));
  if (!parsed.success) throw new Error(`${file} is not a valid scene:\n${formatIssues(parsed.error.issues)}`);
  const menu = await loadMenu(join(dirname(file), "menu.json"));
  return { file, menu, scene: parsed.data };
}

/** Every *.scene.json under a fixtures root, one folder per restaurant. */
export async function findSceneFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    for (const name of await readdir(join(root, entry.name))) {
      if (name.endsWith(".scene.json")) files.push(join(root, entry.name, name));
    }
  }
  return files.sort();
}

export function sceneName(file: string): string {
  return basename(file, ".scene.json");
}

function formatIssues(issues: { path: PropertyKey[]; message: string }[]): string {
  return issues.map((i) => `  ${i.path.map(String).join(".") || "(root)"}: ${i.message}`).join("\n");
}
