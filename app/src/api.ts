import type { Brief, ContentKind, EditorAction, Project, ProjectIssue, Scene } from './engine'

export type OpenIssue = ProjectIssue & { key: string }

export interface ProjectView {
  project: Project
  issues: Record<string, OpenIssue[]>
  canUndo: boolean
  canRedo: boolean
  refit?: string[]
  ms?: number
  failed?: string[]
}

export interface Meta {
  formats: { id: string; name: string; unit: 'mm' | 'px'; role: 'full-menu' | 'promo'; maxPages: number }[]
  styles: { id: string; name: string }[]
  ai: boolean
  kinds: { id: ContentKind; name: string; layout: 'list' | 'poster'; tagline: string; example: string; defaultFormats: string[] }[]
  samples: { id: string; kind: ContentKind; title: string }[]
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
  create: (args: { menu: Brief['menu']; formats: string[]; style: string; menuUrl?: string; ai: boolean }) => call<ProjectView>('/api/projects', { body: args }),
  sample: (fixture: string, style: string) => call<ProjectView>('/api/projects/sample', { body: { fixture, style } }),
  act: (id: string, action: EditorAction) => call<ProjectView>(`/api/projects/${id}/actions`, { body: action }),
  previews: (menu: Brief['menu'], format: string, menuUrl?: string) =>
    call<{ scenes: Record<string, Scene | null> }>('/api/previews', { body: { menu, format, ...(menuUrl ? { menuUrl } : {}) } }),
  exportUrl: (id: string) => `/api/projects/${id}/export.zip`,
}

/** The font stylesheet a style needs, served by the engine: @import'ed into the scene's own CSS. */
export const fontImport = (style: string, text: string) =>
  `@import url("/api/fonts/${style}.css${/[ऀ-ॿ]/.test(text) ? '?devanagari' : ''}");`
