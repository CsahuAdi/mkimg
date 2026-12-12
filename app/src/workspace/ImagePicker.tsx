import { useEffect, useRef, useState } from 'react'
import { api, assetUrl, usageText, type ImageUsage, type LibraryImage, type StockResult } from '../api'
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
  /** Backgrounds: abstract images from a prompt, never photos of things. */
  generate?: { available: boolean }
  /** Photos: versions of a scene or mood drawn for the design, checked by the AI, to choose between. */
  draw?: { available: boolean; subject?: string; usage?: ImageUsage }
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
    ...(props.generate || props.draw ? [['generate', 'Generate'] as [Tab, string]] : []),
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
      {tab === 'generate' && props.draw && <Draw projectId={props.projectId} aspect={props.aspect} {...props.draw} onPick={(img) => props.onPick(img.asset)} />}
      {tab === 'generate' && !props.draw && props.generate && <Generate available={props.generate.available} busy={busy} onPrompt={(prompt) => run(() => api.generate(props.projectId, prompt))} />}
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

/** Draws versions of the photo; the owner picks one, or draws again. */
function Draw(props: { projectId: string; aspect: 'wide' | 'tall' | 'square'; available: boolean; subject?: string; usage?: ImageUsage; onPick: (img: LibraryImage) => void }) {
  const [subject, setSubject] = useState(props.subject ?? '')
  const [drawing, setDrawing] = useState(false)
  const [error, setError] = useState<string>()
  const [result, setResult] = useState<{ pictures: LibraryImage[]; turnedDown?: string; reviewed: boolean }>()
  const [usage, setUsage] = useState(props.usage)
  if (!props.available) {
    return <p className="notice">No image model is set up. Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN to engine/.env to draw pictures.</p>
  }
  const draw = async () => {
    setDrawing(true)
    setError(undefined)
    try {
      const r = await api.drawPictures(props.projectId, { ...(subject.trim() ? { subject: subject.trim() } : {}), count: 2, aspect: props.aspect })
      setResult(r)
      if (r.usage) setUsage(r.usage)
    } catch (err) {
      setError((err as Error).message)
      if (/allowance/i.test((err as Error).message) && usage) setUsage({ ...usage, exhausted: true })
    } finally {
      setDrawing(false)
    }
  }
  const out = usage?.exhausted
  return (
    <div>
      <label className="picker-label" htmlFor="draw-subject">
        What the picture should show
      </label>
      <input id="draw-subject" className="picker-subject" value={subject} placeholder="A scene or mood: warm oil lamps on stone steps" onChange={(e) => setSubject(e.target.value)} />
      <button className="btn btn-small" disabled={drawing || out} onClick={draw}>
        {drawing ? 'Drawing…' : result ? 'Draw again' : 'Draw 2 versions'}
      </button>
      {drawing && <p className="faint picker-note">Drawing two versions and having the AI look at them: about 15 seconds.</p>}
      {error && <p className="picker-error">{error}</p>}
      {result && result.pictures.length > 0 && (
        <div className="thumbs">
          {result.pictures.map((img) => (
            <button key={img.id} className="thumb" title="Use this picture" onClick={() => props.onPick(img)}>
              <img src={assetUrl(img.id)} alt={img.title} />
              <span>Use this</span>
            </button>
          ))}
        </div>
      )}
      {result && (result.turnedDown || result.pictures.length === 0) && (
        <p className="faint picker-note">
          {result.pictures.length === 0 ? 'None passed the AI\'s look' : 'The AI turned some down'}
          {result.turnedDown ? ` (${result.turnedDown})` : ''}. {result.pictures.length === 0 ? 'Try plainer words, or draw again.' : ''}
        </p>
      )}
      <p className="faint picker-note">
        Scenes and moods only: never your products, people or words. Marked as generated in the credits.{usageText(usage) ? ` ${usageText(usage)}` : ''}
      </p>
    </div>
  )
}

function Generate(props: { available: boolean; busy: boolean; onPrompt: (prompt: string) => void }) {
  const [prompt, setPrompt] = useState('')
  if (!props.available) {
    return <p className="notice">No image model is set up, so backgrounds are the drawn patterns. Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN to engine/.env to draw them.</p>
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
