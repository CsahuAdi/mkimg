import type { Asset, Brief, ContentKind, EditorAction, Project, ProjectIssue, Scene } from './engine'

export type OpenIssue = ProjectIssue & { key: string }

export interface ProjectView {
  project: Project
  issues: Record<string, OpenIssue[]>
  canUndo: boolean
  canRedo: boolean
  refit?: string[]
  /** Formats laid out again from their content. */
  relaid?: string[]
  /** What the owner should know about the result of an edit. */
  notes?: string[]
  ms?: number
  failed?: string[]
}

/** What a change asked for in words did. */
export interface AskReply {
  changes: string[]
  reply: string
  written: string[]
  /** Web searches run for facts the request needed, and the pages the change used. */
  searched: string[]
  found: { title: string; url: string }[]
}

export interface Meta {
  formats: { id: string; name: string; unit: 'mm' | 'px'; role: 'full-menu' | 'promo'; maxPages: number }[]
  styles: { id: string; name: string }[]
  ai: boolean
  /** Whether facts the owner asks for but does not give can be looked up on the web. */
  search: boolean
  kinds: { id: ContentKind; name: string; layout: 'list' | 'poster'; tagline: string; example: string; defaultFormats: string[] }[]
  samples: { id: string; kind: ContentKind; title: string }[]
  /** Whether an image model can draw pictures and backgrounds. */
  imageGeneration: boolean
  /** How much of today's free drawing allowance is used. */
  imageUsage?: ImageUsage
  patterns: { id: string; name: string }[]
}

/** Today's drawing allowance: about perDay pictures, back at resetsAt (midnight UTC). */
export interface ImageUsage {
  used: number
  perDay: number
  exhausted: boolean
  resetsAt: string
}

/** The allowance in words, or nothing while plenty is left. */
export function usageText(u: ImageUsage | undefined): string | undefined {
  if (!u) return undefined
  const back = new Date(u.resetsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (u.exhausted) return `Today's free drawing allowance is used up; it comes back at ${back}.`
  const left = Math.max(0, u.perDay - u.used)
  return left <= 20 ? `About ${left} pictures left on today's free allowance (back at ${back}).` : `About ${left} pictures left today on the free allowance.`
}

/** An image in the library, with the scene asset that points at it. */
export interface LibraryImage {
  id: string
  width: number
  height: number
  source: 'upload' | 'stock' | 'generated'
  licence: string
  title: string
  credit?: string
  asset: Asset
}

export interface ReadDocument {
  text: string
  via: 'pdf-text' | 'docx' | 'text' | 'model'
  type: 'pdf' | 'docx' | 'text' | 'image'
  pages?: number
  photo?: boolean
  notes: string[]
  image?: LibraryImage
}

export interface StockResult {
  id: string
  title: string
  thumbnail: string
  width?: number
  height?: number
  creator?: string
  licence: string
  attribution: string
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

async function call<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(path, {
    method: init?.method ?? (init?.body === undefined ? 'GET' : 'POST'),
    headers: init?.body === undefined ? {} : { 'content-type': 'application/json' },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError((data as { error?: string }).error ?? `Request failed (${res.status})`, res.status)
  return data as T
}

export const api = {
  meta: () => call<Meta>('/api/meta'),
  projects: () => call<{ projects: (Pick<Project, 'id' | 'name' | 'formats' | 'style' | 'updatedAt'> & { kind: ContentKind })[] }>('/api/projects'),
  project: (id: string) => call<ProjectView>(`/api/projects/${id}`),
  brief: (text: string, kind?: ContentKind) => call<{ brief: Brief }>('/api/brief', { body: { text, ...(kind ? { kind } : {}) } }),
  create: (args: { menu: Brief['menu']; formats: string[]; style: string; menuUrl?: string; picture?: string; pictures?: { mode: 'own' | 'stock' | 'generate' | 'none'; assets: string[] }; ai: boolean; source?: { text: string; pages: { title: string; url: string; content: string }[]; requests: string[] } }) =>
    call<ProjectView>('/api/projects', { body: args }),
  ask: (id: string, request: string, focus?: { format: string; node: string }) => call<ProjectView & AskReply>(`/api/projects/${id}/ask`, { body: { request, ...(focus ? { focus } : {}) } }),
  /** A change to the content still being checked, before there is a design. */
  askBrief: (args: { request: string; menu: Brief['menu']; formats: string[]; style: string; input?: string; sources?: { title: string; url: string; content: string }[]; requests?: string[] }) =>
    call<{ menu: Brief['menu']; formats: Brief['formats']; style: Brief['style']; sources: { title: string; url: string; content: string }[]; requests: string[]; notes: string[] } & AskReply>('/api/brief/ask', { body: args }),
  sample: (fixture: string, style: string) => call<ProjectView>('/api/projects/sample', { body: { fixture, style } }),
  act: (id: string, action: EditorAction) => call<ProjectView>(`/api/projects/${id}/actions`, { body: action }),
  previews: (menu: Brief['menu'], format: string, menuUrl?: string) =>
    call<{ scenes: Record<string, Scene | null> }>('/api/previews', { body: { menu, format, ...(menuUrl ? { menuUrl } : {}) } }),
  exportUrl: (id: string) => `/api/projects/${id}/export.zip`,
  /** A file the owner has (PDF, Word, CSV, a photo of a menu), read to text for them to check. */
  readDocument: async (file: File) => {
    const res = await fetch(`/api/brief/document?name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream' }, body: file })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new ApiError((data as { error?: string }).error ?? `That file could not be read (${res.status})`, res.status)
    return data as ReadDocument
  },
  library: () => call<{ assets: LibraryImage[] }>('/api/assets'),
  upload: async (file: File) => {
    const res = await fetch(`/api/assets?name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream' }, body: file })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new ApiError((data as { error?: string }).error ?? `Upload failed (${res.status})`, res.status)
    return data as LibraryImage
  },
  stock: (q: string, aspect?: 'wide' | 'tall' | 'square') => call<{ results: StockResult[] }>(`/api/stock?q=${encodeURIComponent(q)}${aspect ? `&aspect=${aspect}` : ''}`),
  importStock: (id: string) => call<LibraryImage>('/api/stock/import', { body: { id } }),
  generate: (project: string, prompt: string) => call<LibraryImage>('/api/generate', { body: { project, prompt } }),
  /** Fresh versions of the design's photo, each checked by the AI. */
  drawPictures: (project: string, args: { subject?: string; count?: number; aspect?: 'wide' | 'tall' | 'square' }) =>
    call<{ subject: string; pictures: LibraryImage[]; turnedDown?: string; reviewed: boolean; usage?: ImageUsage }>(`/api/projects/${project}/pictures/draw`, { body: args }),
}

/** Where the app loads a library image from: the engine serves it by id. */
export const assetUrl = (id: string) => `/api/assets/${id}`

/** The font stylesheet a style needs, served by the engine: @import'ed into the scene's own CSS. */
export const fontImport = (style: string, text: string) =>
  `@import url("/api/fonts/${style}.css${/[ऀ-ॿ]/.test(text) ? '?devanagari' : ''}");`
