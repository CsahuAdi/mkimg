import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as z from "zod";
import type { Asset } from "../schema";
import { storeId } from "./ids";

/** Where an image came from, and what the owner may do with it. */
export const AssetRecord = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  mime: z.enum(["image/jpeg", "image/png", "image/webp", "image/gif"]),
  width: z.int().positive(),
  height: z.int().positive(),
  bytes: z.int().positive(),
  source: z.enum(["upload", "stock", "generated"]),
  licence: z.enum(["user-owned", "stock", "public-domain", "generated"]),
  /** The credit a licence asks for ("Photo by … on Flickr, CC BY 2.0"), shown with the design. */
  credit: z.string().optional(),
  /** The file name the owner gave, a stock title, or the prompt an image was generated from. */
  title: z.string().optional(),
  /** A generated picture's subject, colours and shape, so the same picture is not drawn twice. */
  drawnFor: z.string().optional(),
  /** Where a stock image was found, for the owner's records. */
  sourceUrl: z.string().optional(),
  licenceUrl: z.string().optional(),
  createdAt: z.string(),
});
export type AssetRecord = z.infer<typeof AssetRecord>;

export const MAX_ASSET_BYTES = 15 * 1024 * 1024;

const EXT: Record<AssetRecord["mime"], string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };

export class AssetError extends Error {
  /** The HTTP status that fits: 400 for a bad file or request, 429 for no quota, 502 for a failing service. */
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

/** The image type from its first bytes, not from its name or a header the client sent. */
export function sniffImage(data: Uint8Array): AssetRecord["mime"] | undefined {
  const b = (i: number) => data[i] ?? -1;
  if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47) return "image/png";
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return "image/jpeg";
  if (b(0) === 0x52 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x46 && b(8) === 0x57 && b(9) === 0x45 && b(10) === 0x42 && b(11) === 0x50) return "image/webp";
  if (b(0) === 0x47 && b(1) === 0x49 && b(2) === 0x46) return "image/gif";
  return undefined;
}

/** Pixel size from the file's own header: PNG, JPEG, WebP and GIF. */
export function imageSize(data: Uint8Array, mime: AssetRecord["mime"]): { width: number; height: number } | undefined {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  try {
    if (mime === "image/png") return { width: v.getUint32(16), height: v.getUint32(20) };
    if (mime === "image/gif") return { width: v.getUint16(6, true), height: v.getUint16(8, true) };
    if (mime === "image/webp") {
      const kind = String.fromCharCode(data[12]!, data[13]!, data[14]!, data[15]!);
      if (kind === "VP8 ") return { width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff };
      if (kind === "VP8L") {
        const bits = v.getUint32(21, true);
        return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
      }
      if (kind === "VP8X") {
        const w = 1 + (data[24]! | (data[25]! << 8) | (data[26]! << 16));
        const h = 1 + (data[27]! | (data[28]! << 8) | (data[29]! << 16));
        return { width: w, height: h };
      }
      return undefined;
    }
    // JPEG: walk the markers to the frame header (SOF0 to SOF15, except DHT, JPG and DAC).
    let i = 2;
    while (i + 9 < data.length) {
      if (data[i] !== 0xff) return undefined;
      const marker = data[i + 1]!;
      const len = v.getUint16(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { width: v.getUint16(i + 7), height: v.getUint16(i + 5) };
      }
      i += 2 + len;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * The image library: one file per image and a JSON record beside it, under one folder.
 * Writes go through a temporary file so a crash never leaves half an image.
 */
export class AssetStore {
  constructor(readonly dir: string) {}

  async put(data: Uint8Array, meta: Omit<AssetRecord, "id" | "mime" | "width" | "height" | "bytes" | "createdAt">): Promise<AssetRecord> {
    if (data.byteLength > MAX_ASSET_BYTES) throw new AssetError(`That image is ${(data.byteLength / 1048576).toFixed(1)} MB; the limit is 15 MB`);
    const mime = sniffImage(data);
    if (!mime) throw new AssetError("That file is not a JPEG, PNG, WebP or GIF image");
    const size = imageSize(data, mime);
    if (!size || size.width < 1 || size.height < 1) throw new AssetError("That image could not be read");
    const record = AssetRecord.parse({ ...meta, id: randomUUID(), mime, ...size, bytes: data.byteLength, createdAt: new Date().toISOString() });
    await mkdir(this.dir, { recursive: true });
    const file = join(this.dir, `${record.id}.${EXT[mime]}`);
    await writeFile(`${file}.tmp`, data);
    await rename(`${file}.tmp`, file);
    await writeFile(join(this.dir, `${record.id}.json`), JSON.stringify(record, null, 2));
    return record;
  }

  async get(id: string): Promise<AssetRecord> {
    if (!/^[a-z0-9-]+$/.test(id)) throw new AssetError(`Bad image id "${id}"`);
    try {
      return AssetRecord.parse(JSON.parse(await readFile(join(this.dir, `${id}.json`), "utf8")));
    } catch {
      throw new AssetError(`No image "${id}"`);
    }
  }

  async read(id: string): Promise<{ record: AssetRecord; data: Buffer }> {
    const record = await this.get(id);
    return { record, data: await readFile(join(this.dir, `${record.id}.${EXT[record.mime]}`)) };
  }

  /** Newest first. */
  async list(): Promise<AssetRecord[]> {
    await mkdir(this.dir, { recursive: true });
    const files = (await readdir(this.dir)).filter((f) => f.endsWith(".json"));
    const records = await Promise.all(files.map((f) => this.get(f.slice(0, -5)).catch(() => undefined)));
    return records.filter((r): r is AssetRecord => Boolean(r)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** An image as a data URL, for rendering in a page that cannot reach this server (export, fitting). */
  async dataUrl(id: string): Promise<string> {
    const { record, data } = await this.read(id);
    return `data:${record.mime};base64,${data.toString("base64")}`;
  }
}

export { storeId } from "./ids";

/** The scene's asset record for a library image. */
export function sceneAsset(record: AssetRecord, focal: [number, number] = [0.5, 0.5]): Asset {
  const src = record.source === "upload" ? `upload:${record.id}` : record.source === "stock" ? `stock:openverse:${record.id}` : `generated:${record.id}`;
  return { src, licence: record.licence, ...(record.credit ? { credit: record.credit } : {}), focal, ops: [] };
}

/**
 * Resolves every library image a set of scenes uses to a data URL, ahead of rendering: the renderer
 * is synchronous and pure, so it gets a lookup, not the store.
 */
export async function assetUrls(store: AssetStore, assets: Asset[]): Promise<Map<string, string>> {
  const urls = new Map<string, string>();
  for (const a of assets) {
    const id = storeId(a.src);
    if (id && !urls.has(a.src)) urls.set(a.src, await store.dataUrl(id).catch(() => ""));
  }
  return urls;
}
