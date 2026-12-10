import { useEffect, useRef, useState } from 'react'
import { api, assetUrl, type LibraryImage, type StockResult } from '../api'
import type { Asset } from '../engine'

type Tab = 'upload' | 'stock' | 'library' | 'generate'

/**
 * Where an image comes from: the owner's own upload, an openly licensed stock photo, the library of
 * images already used, or (for backgrounds, when an image model is set up) a generated one.
 */
export function ImagePicker(props: {
  projectId: string
  /** The shape of the space it fills, so stock search can prefer photos that fit. */
  aspect: 'wide' | 'tall' | 'square'
  /** Backgrounds only: generated images are never photos of things. */
  generate?: { available: boolean }
  /** What stock search starts with. */
  query?: string
  onPick: (asset: Asset) => void
  onCancel: () => void
}) {
  const [tab, setTab] = useState<Tab>('upload')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const run = async (work: () => Promise<LibraryImage>) => {
    setBusy(true)
    setError(undefined)
    try {
      props.onPick((await work()).asset)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const tabs: [Tab, string][] = [
    ['upload', 'Upload'],
    ['stock', 'Stock'],
    ['library', 'Library'],
    ...(props.generate ? [['generate', 'Generate'] as [Tab, string]] : []),
  ]

  return (
    <div className="picker">
      <div className="seg picker-tabs">
        {tabs.map(([id, name]) => (
          <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>
            {name}
          </button>
        ))}
      </div>
      {tab === 'upload' && <Upload busy={busy} onFile={(file) => run(() => api.upload(file))} />}
      {tab === 'stock' && <Stock busy={busy} aspect={props.aspect} query={props.query} onPick={(r) => run(() => api.importStock(r.id))} />}
      {tab === 'library' && <Library busy={busy} onPick={(img) => props.onPick(img.asset)} />}
      {tab === 'generate' && props.generate && <Generate available={props.generate.available} busy={busy} onPrompt={(prompt) => run(() => api.generate(props.projectId, prompt))} />}
      {busy && <p className="faint picker-note">Adding the image…</p>}
      {error && <p className="picker-error">{error}</p>}
      <button className="link" onClick={props.onCancel}>
        Cancel
      </button>
    </div>
  )
}

function Upload(props: { busy: boolean; onFile: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  return (
    <div
      className={`dropzone${over ? ' over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        const file = e.dataTransfer.files[0]
        if (file) props.onFile(file)
      }}
    >
      <p>Drop a photo here</p>
      <button className="btn btn-small" disabled={props.busy} onClick={() => input.current?.click()}>
        Choose a file
      </button>
      <p className="faint">JPEG, PNG, WebP or GIF, up to 15 MB. Only photos you own or may use.</p>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) props.onFile(file)
          e.target.value = ''
        }}
      />
    </div>
  )
}

function Stock(props: { busy: boolean; aspect: 'wide' | 'tall' | 'square'; query?: string; onPick: (r: StockResult) => void }) {
  const [q, setQ] = useState(props.query ?? '')
  const [results, setResults] = useState<StockResult[]>()
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string>()
  const search = async () => {
    if (!q.trim()) return
    setSearching(true)
    setError(undefined)
    try {
      setResults((await api.stock(q, props.aspect)).results)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSearching(false)
    }
  }
  return (
    <div>
      <form
        className="picker-search"
        onSubmit={(e) => {
          e.preventDefault()
          search()
        }}
      >
        <input value={q} placeholder="Search free photos" onChange={(e) => setQ(e.target.value)} />
        <button className="btn btn-small" disabled={searching || !q.trim()}>
          {searching ? 'Searching…' : 'Search'}
        </button>
      </form>
      {error && <p className="picker-error">{error}</p>}
      {results && results.length === 0 && <p className="faint picker-note">Nothing found. Try fewer or plainer words.</p>}
      {results && results.length > 0 && (
        <div className="thumbs">
          {results.map((r) => (
            <button key={r.id} className="thumb" disabled={props.busy} title={r.attribution} onClick={() => props.onPick(r)}>
              <img src={r.thumbnail} alt={r.title} loading="lazy" />
              <span>
                {r.creator ?? 'Unknown'} · {r.licence}
              </span>
            </button>
          ))}
        </div>
      )}
      <p className="faint picker-note">Public-domain and CC BY photos from Openverse. CC BY photos need a credit; it goes in the export.</p>
    </div>
  )
}

function Library(props: { busy: boolean; onPick: (img: LibraryImage) => void }) {
  const [images, setImages] = useState<LibraryImage[]>()
  useEffect(() => {
    api.library().then((r) => setImages(r.assets), () => setImages([]))
  }, [])
  if (!images) return <p className="faint picker-note">Loading…</p>
  if (images.length === 0) return <p className="faint picker-note">No images yet: upload one, or pick one from stock.</p>
  return (
    <div className="thumbs">
      {images.map((img) => (
        <button key={img.id} className="thumb" disabled={props.busy} title={img.credit ?? img.title} onClick={() => props.onPick(img)}>
          <img src={assetUrl(img.id)} alt={img.title} loading="lazy" />
          <span>{img.source === 'upload' ? 'Yours' : img.source === 'generated' ? 'Generated' : 'Stock'}</span>
        </button>
      ))}
    </div>
  )
}

function Generate(props: { available: boolean; busy: boolean; onPrompt: (prompt: string) => void }) {
  const [prompt, setPrompt] = useState('')
  if (!props.available) {
    return <p className="notice">No image model is set up, so backgrounds are the drawn patterns. Generated backgrounds need an API key with image quota (the free tier has none).</p>
  }
  return (
    <div>
      <textarea className="picker-prompt" rows={3} value={prompt} placeholder="A mood or a texture: warm terracotta plaster, soft morning light" onChange={(e) => setPrompt(e.target.value)} />
      <button className="btn btn-small" disabled={props.busy || prompt.trim().length < 3} onClick={() => props.onPrompt(prompt)}>
        Generate
      </button>
      <p className="faint picker-note">Backgrounds and textures only: never food, products, people or words. Use your own photos for those.</p>
    </div>
  )
}
