import { AssetError, MAX_ASSET_BYTES, type AssetRecord, type AssetStore } from "./store";

/**
 * Stock photos from Openverse: openly licensed and public-domain images, searchable with no key.
 * Only licences that allow commercial use and changes without passing a licence on to the design:
 * CC0, the public-domain mark, and CC BY (which asks for a credit, kept with the image).
 */
const API = "https://api.openverse.org/v1/images/";
const LICENCES = "cc0,pdm,by";
/** Openverse asks API clients to say who they are; a generic name, nothing about the owner. */
const HEADERS = { "user-agent": "mkimg-design-engine/0.1", accept: "application/json" };

export interface StockResult {
  id: string;
  title: string;
  thumbnail: string;
  width?: number;
  height?: number;
  creator?: string;
  licence: string;
  /** The credit to show, as the source words it. */
  attribution: string;
  provider?: string;
}

interface OpenverseImage {
  id: string;
  title?: string;
  url?: string;
  thumbnail: string;
  width?: number;
  height?: number;
  creator?: string;
  license: string;
  license_version?: string;
  license_url: string;
  attribution: string;
  provider?: string;
  foreign_landing_url?: string;
  mature: boolean;
}

export type StockFetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<Response>;

export async function searchStock(query: string, opts: { aspect?: "wide" | "tall" | "square"; fetch?: StockFetch } = {}): Promise<StockResult[]> {
  const q = query.trim().slice(0, 200);
  if (!q) return [];
  const params = new URLSearchParams({ q, license: LICENCES, page_size: "20", mature: "false", category: "photograph" });
  if (opts.aspect) params.set("aspect_ratio", opts.aspect);
  const res = await (opts.fetch ?? fetch)(`${API}?${params}`, { headers: HEADERS });
  if (res.status === 429) throw new AssetError("The stock library is busy; try again in a minute", 429);
  if (!res.ok) throw new AssetError(`Stock search failed (${res.status})`, 502);
  const body = (await res.json()) as { results: OpenverseImage[] };
  return body.results
    .filter((r) => !r.mature && r.url)
    .map((r) => ({
      id: r.id,
      title: r.title ?? "Untitled",
      thumbnail: r.thumbnail,
      ...(r.width ? { width: r.width } : {}),
      ...(r.height ? { height: r.height } : {}),
      ...(r.creator ? { creator: r.creator } : {}),
      licence: `${r.license.toUpperCase()}${r.license_version ? ` ${r.license_version}` : ""}`,
      attribution: r.attribution,
      ...(r.provider ? { provider: r.provider } : {}),
    }));
}

/** Copies a stock image into the library with its licence and credit, so designs never hotlink it. */
export async function importStock(store: AssetStore, id: string, opts: { fetch?: StockFetch } = {}): Promise<AssetRecord> {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new AssetError("Bad stock image id");
  const get = opts.fetch ?? fetch;
  const res = await get(`${API}${id}/`, { headers: HEADERS });
  if (!res.ok) throw new AssetError(`That stock image is not available (${res.status})`);
  const image = (await res.json()) as OpenverseImage;
  if (!["cc0", "pdm", "by"].includes(image.license)) throw new AssetError(`That image's licence (${image.license}) does not allow use in a design`);
  if (!image.url) throw new AssetError("That stock image has no file");
  const file = await get(image.url, { headers: { "user-agent": HEADERS["user-agent"] } });
  if (!file.ok) throw new AssetError(`The image file could not be downloaded (${file.status})`);
  const length = Number(file.headers.get("content-length") ?? 0);
  if (length > MAX_ASSET_BYTES) throw new AssetError("That stock image is over 15 MB");
  const data = new Uint8Array(await file.arrayBuffer());
  const publicDomain = image.license === "cc0" || image.license === "pdm";
  return store.put(data, {
    source: "stock",
    licence: publicDomain ? "public-domain" : "stock",
    ...(publicDomain ? {} : { credit: image.attribution }),
    title: image.title ?? "Untitled",
    ...(image.foreign_landing_url ? { sourceUrl: image.foreign_landing_url } : {}),
    licenceUrl: image.license_url,
  });
}
