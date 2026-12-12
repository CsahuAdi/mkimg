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
  /** The library it comes from: openverse, pixabay or pexels. */
  source?: StockSource;
  /** Words the library tags it with, for ranking. */
  tags?: string[];
}

export type StockSource = "openverse" | "pixabay" | "pexels";
export type StockAspect = "wide" | "tall" | "square";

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
  tags?: { name: string }[];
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
      source: "openverse" as const,
      ...(r.tags?.length ? { tags: r.tags.map((t) => t.name) } : {}),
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

/** A stock library: search it, and copy a result into the image library with its licence. */
export interface StockProvider {
  readonly source: StockSource;
  search(query: string, opts?: { aspect?: StockAspect }): Promise<StockResult[]>;
  /** `id` is the result's id as `search` gave it. */
  import(store: AssetStore, id: string): Promise<AssetRecord>;
}

export function openverse(opts: { fetch?: StockFetch } = {}): StockProvider {
  return {
    source: "openverse",
    search: (query, o = {}) => searchStock(query, { ...o, ...opts }),
    import: (store, id) => importStock(store, id, opts),
  };
}

async function download(get: StockFetch, url: string, what: string): Promise<Uint8Array> {
  const file = await get(url, { headers: { "user-agent": HEADERS["user-agent"] } });
  if (!file.ok) throw new AssetError(`The ${what} image could not be downloaded (${file.status})`);
  if (Number(file.headers.get("content-length") ?? 0) > MAX_ASSET_BYTES) throw new AssetError("That stock image is over 15 MB");
  return new Uint8Array(await file.arrayBuffer());
}

interface PixabayHit {
  id: number;
  pageURL: string;
  tags: string;
  previewURL: string;
  webformatURL: string;
  largeImageURL: string;
  fullHDURL?: string;
  imageWidth: number;
  imageHeight: number;
  user: string;
}

/**
 * Pixabay: free with a key, under the Pixabay Content License (no credit required; we keep one as a
 * courtesy). Its rules: cache searches for 24 hours, show its URLs only in search results, and copy
 * an image to our own server before using it. The largest file a standard key gets is 1280 px
 * (1920 with full access).
 */
export function pixabay(key: string, opts: { fetch?: StockFetch } = {}): StockProvider {
  const get = opts.fetch ?? fetch;
  const api = async (params: Record<string, string>) => {
    const res = await get(`https://pixabay.com/api/?${new URLSearchParams({ key, ...params })}`, { headers: { accept: "application/json" } });
    if (res.status === 429) throw new AssetError("Pixabay is busy; try again in a minute", 429);
    if (!res.ok) throw new AssetError(`Pixabay search failed (${res.status})`, 502);
    return ((await res.json()) as { hits: PixabayHit[] }).hits;
  };
  const credit = (h: PixabayHit) => `Image by ${h.user} from Pixabay`;
  return {
    source: "pixabay",
    async search(query, o = {}) {
      const q = query.trim().slice(0, 100);
      if (!q) return [];
      const orientation = o.aspect === "wide" ? "horizontal" : o.aspect === "tall" ? "vertical" : "all";
      const hits = await api({ q, image_type: "photo", safesearch: "true", per_page: "30", orientation });
      return hits.map((h) => ({
        id: `pixabay-${h.id}`,
        title: h.tags.split(",")[0]?.trim() || "Pixabay photo",
        thumbnail: h.webformatURL || h.previewURL,
        width: h.imageWidth,
        height: h.imageHeight,
        creator: h.user,
        licence: "Pixabay Content License",
        attribution: credit(h),
        provider: "pixabay",
        source: "pixabay" as const,
        tags: h.tags.split(",").map((t) => t.trim()).filter(Boolean),
      }));
    },
    async import(store, id) {
      const n = /^pixabay-(\d+)$/.exec(id)?.[1];
      if (!n) throw new AssetError("Bad Pixabay image id");
      const hit = (await api({ id: n }))[0];
      if (!hit) throw new AssetError("That Pixabay image is not available");
      const data = await download(get, hit.fullHDURL ?? hit.largeImageURL, "Pixabay");
      return store.put(data, { source: "stock", licence: "stock", credit: credit(hit), title: hit.tags.split(",")[0]?.trim() || "Pixabay photo", sourceUrl: hit.pageURL, licenceUrl: "https://pixabay.com/service/license-summary/" });
    },
  };
}

interface PexelsPhoto {
  id: number;
  width: number;
  height: number;
  url: string;
  photographer: string;
  alt?: string;
  avg_color?: string;
  src: { original: string; large2x: string; large: string; medium: string };
}

/**
 * Pexels: free with a key. It asks for a credit to the photographer and to Pexels, which goes with
 * the image. Files come from the original, scaled to 2400 px on the long side for print.
 */
export function pexels(key: string, opts: { fetch?: StockFetch } = {}): StockProvider {
  const get = opts.fetch ?? fetch;
  const api = async (path: string) => {
    const res = await get(`https://api.pexels.com/v1/${path}`, { headers: { authorization: key, accept: "application/json" } });
    if (res.status === 429) throw new AssetError("Pexels is busy; try again later", 429);
    if (!res.ok) throw new AssetError(`Pexels search failed (${res.status})`, 502);
    return res.json();
  };
  const credit = (p: PexelsPhoto) => `Photo by ${p.photographer} on Pexels`;
  return {
    source: "pexels",
    async search(query, o = {}) {
      const q = query.trim().slice(0, 200);
      if (!q) return [];
      const params = new URLSearchParams({ query: q, per_page: "30" });
      if (o.aspect) params.set("orientation", o.aspect === "wide" ? "landscape" : o.aspect === "tall" ? "portrait" : "square");
      const { photos } = (await api(`search?${params}`)) as { photos: PexelsPhoto[] };
      return photos.map((p) => ({
        id: `pexels-${p.id}`,
        title: p.alt || "Pexels photo",
        thumbnail: p.src.medium,
        width: p.width,
        height: p.height,
        creator: p.photographer,
        licence: "Pexels License",
        attribution: credit(p),
        provider: "pexels",
        source: "pexels" as const,
        ...(p.alt ? { tags: p.alt.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2) } : {}),
      }));
    },
    async import(store, id) {
      const n = /^pexels-(\d+)$/.exec(id)?.[1];
      if (!n) throw new AssetError("Bad Pexels image id");
      const p = (await api(`photos/${n}`)) as PexelsPhoto;
      const url = `${p.src.original}${p.src.original.includes("?") ? "&" : "?"}auto=compress&cs=tinysrgb&w=${p.width >= p.height ? 2400 : Math.round((2400 * p.width) / p.height)}`;
      const data = await download(get, url, "Pexels");
      return store.put(data, { source: "stock", licence: "stock", credit: credit(p), title: p.alt || "Pexels photo", sourceUrl: p.url, licenceUrl: "https://www.pexels.com/license/" });
    },
  };
}

const DAY = 24 * 60 * 60 * 1000;

/**
 * Every stock library set up, searched together. Searches are kept for a day (Pixabay requires it,
 * and it spares the others), and an import goes to the library a result came from.
 */
export class StockLibrary {
  private readonly cache = new Map<string, { at: number; results: StockResult[] }>();
  constructor(readonly providers: StockProvider[]) {}

  get sources(): StockSource[] {
    return this.providers.map((p) => p.source);
  }

  /** Each library's results, best libraries first; a library that fails is skipped if another answers. */
  async search(query: string, opts: { aspect?: StockAspect } = {}): Promise<StockResult[]> {
    const lists = await Promise.allSettled(this.providers.map((p) => this.cached(p, query, opts)));
    const ok = lists.flatMap((l) => (l.status === "fulfilled" ? [l.value] : []));
    if (!ok.length && lists.length) throw (lists.find((l) => l.status === "rejected") as PromiseRejectedResult).reason;
    return ok.flat();
  }

  async import(store: AssetStore, id: string): Promise<AssetRecord> {
    const source = /^(pixabay|pexels)-/.exec(id)?.[1] ?? "openverse";
    const p = this.providers.find((x) => x.source === source);
    if (!p) throw new AssetError(`No ${source} key is set up`);
    return p.import(store, id);
  }

  private async cached(p: StockProvider, query: string, opts: { aspect?: StockAspect }) {
    const key = `${p.source}|${opts.aspect ?? ""}|${query.trim().toLowerCase()}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < DAY) return hit.results;
    const results = await p.search(query, opts);
    this.cache.set(key, { at: Date.now(), results });
    if (this.cache.size > 500) this.cache.delete(this.cache.keys().next().value!);
    return results;
  }
}

/** The libraries the keys allow, best first: Pexels and Pixabay with keys, then Openverse, which needs none. */
export function stockFromEnv(env: Record<string, string | undefined>, opts: { fetch?: StockFetch } = {}): StockLibrary {
  return new StockLibrary([
    ...(env.PEXELS_API_KEY ? [pexels(env.PEXELS_API_KEY, opts)] : []),
    ...(env.PIXABAY_API_KEY ? [pixabay(env.PIXABAY_API_KEY, opts)] : []),
    openverse(opts),
  ]);
}
