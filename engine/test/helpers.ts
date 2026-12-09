import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { findSceneFiles, loadScene, type LoadedScene } from "../src/fixtures/load";
import { renderScene } from "../src/renderer";
import type { MenuDocument, Scene } from "../src/schema";
import { getStyle } from "../src/styles";

export const FIXTURES = join(fileURLToPath(new URL(".", import.meta.url)), "..", "fixtures");

export async function allFixtures(): Promise<LoadedScene[]> {
  return Promise.all((await findSceneFiles(FIXTURES)).map(loadScene));
}

export async function fixture(restaurant: string, scene: string): Promise<LoadedScene> {
  return loadScene(join(FIXTURES, restaurant, `${scene}.scene.json`));
}

export function render(menu: MenuDocument, scene: Scene): string {
  return renderScene({ menu, scene, style: getStyle(scene.style.id) });
}

/** The rendered <li> for one dish, or undefined when the dish is not on the page. */
export function itemHtml(html: string, itemId: string): string | undefined {
  return html.match(new RegExp(`<li class="ms-item" data-item-id="${itemId}"[^>]*>.*?</li>`))?.[0];
}

export function clone<T>(value: T): T {
  return structuredClone(value);
}
