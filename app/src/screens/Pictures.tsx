import { useRef, useState } from 'react'
import { api, assetUrl, type LibraryImage, type Meta, type ProjectView } from '../api'
import type { Brief } from '../engine'
import { Onboarding } from './Onboarding'

type Mode = 'own' | 'stock' | 'generate' | 'none'

const WORKING: Record<Mode, string> = {
  own: 'Placing your photo and checking every page…',
  stock: 'Finding stock photos, having the AI look at them, then checking every page…',
  generate: 'Drawing a picture, having the AI look at it, then checking every page…',
  none: 'Laying it out without a photo and checking every page…',
}

/**
 * Pictures come before the design: the owner's own photos first, since stock is a gamble. The owner
 * decides whether the engine may look for stock photos or draw one; either way the AI looks at a
 * picture before it goes in, and at every page after.
 */
export function Pictures(props: { meta: Meta; brief: Brief; style: string; ai: boolean; onBack: () => void; onCreated: (view: ProjectView) => void; onHome: () => void }) {
  const { brief } = props
  const [mine, setMine] = useState<LibraryImage[]>([])
  const [subject, setSubject] = useState(brief.picture ?? '')
  const [uploading, setUploading] = useState(0)
  const [busy, setBusy] = useState<Mode>()
  const [error, setError] = useState<string>()
  const [over, setOver] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const add = async (files: FileList | File[]) => {
    setError(undefined)
    for (const file of Array.from(files).slice(0, 20)) {
      setUploading((n) => n + 1)
      try {
        const image = await api.upload(file)
        setMine((m) => [...m, image])
      } catch (err) {
        setError((err as Error).message)
      } finally {
        setUploading((n) => n - 1)
      }
    }
  }

  const create = async (mode: Mode) => {
    setBusy(mode)
    setError(undefined)
    try {
      const source = { text: brief.input ?? '', pages: (brief.sources ?? []).map((s) => ({ title: s.title, url: s.url, content: s.content ?? '' })), requests: brief.requests ?? [] }
      const picture = subject.trim()
      props.onCreated(
        await api.create({
          menu: brief.menu,
          formats: brief.formats,
          style: props.style,
          ai: props.ai,
          source,
          pictures: { mode, assets: mode === 'own' ? mine.map((m) => m.id) : [] },
          ...(picture ? { picture } : {}),
          ...(brief.menuUrl ? { menuUrl: brief.menuUrl } : {}),
        }),
      )
    } catch (err) {
      setError((err as Error).message)
      setBusy(undefined)
    }
  }

  const locked = Boolean(busy) || uploading > 0
  return (
    <Onboarding step={3} onHome={props.onHome}>
      <h1>Pictures</h1>
      <p className="muted">A photo of your own (your shop, your work, your event) makes the design yours. Bring some, or let the AI find or draw one. It looks at every picture before it goes in.</p>

      <div
        className={`dropzone pictures-drop${over ? ' over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          if (e.dataTransfer.files.length) add(e.dataTransfer.files)
        }}
      >
        <p>Drop your photos here</p>
        <button className="btn btn-small" disabled={locked} onClick={() => input.current?.click()}>
          Choose photos
        </button>
        <p className="faint">JPEG, PNG, WebP or GIF, up to 15 MB each. Only photos you own or may use.</p>
        <input
          ref={input}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,image/gif"
          hidden
          onChange={(e) => {
            if (e.target.files?.length) add(e.target.files)
            e.target.value = ''
          }}
        />
      </div>

      {(mine.length > 0 || uploading > 0) && (
        <div className="own-thumbs">
          {mine.map((m) => (
            <figure key={m.id}>
              <img src={assetUrl(m.id)} alt={m.title} />
              <button className="own-remove" aria-label={`Leave out ${m.title}`} disabled={locked} onClick={() => setMine((all) => all.filter((x) => x.id !== m.id))}>
                ×
              </button>
            </figure>
          ))}
          {uploading > 0 && <figure className="own-loading">Adding…</figure>}
        </div>
      )}

      <label className="picture-subject">
        <span>What the AI should look for or draw</span>
        <input value={subject} disabled={locked} placeholder="A scene, place or mood: diwali oil lamps, spices on a table" onChange={(e) => setSubject(e.target.value)} maxLength={100} />
      </label>

      <div className="picture-choices">
        <button className="btn btn-primary btn-big" disabled={locked || mine.length === 0} onClick={() => create('own')}>
          {busy === 'own' ? 'Working…' : mine.length > 1 ? `Use my ${mine.length} photos` : 'Use my photo'}
        </button>
        <button className="btn btn-big" disabled={locked} onClick={() => create('stock')}>
          {busy === 'stock' ? 'Working…' : 'Find stock photos for me'}
        </button>
        <button
          className="btn btn-big"
          disabled={locked || !props.meta.imageGeneration}
          title={props.meta.imageGeneration ? undefined : 'No image model is set up: add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN to engine/.env'}
          onClick={() => create('generate')}
        >
          {busy === 'generate' ? 'Working…' : 'Generate a picture for me'}
        </button>
        <button className="btn btn-link" disabled={locked} onClick={() => create('none')}>
          No pictures
        </button>
      </div>
      <p className="faint picture-rules">
        Stock photos are openly licensed and credited when their licence asks. Generated pictures show scenes and moods only, never your products, people or words, and are marked as generated.
        {!props.meta.imageGeneration && ' Generating needs an image model set up on the engine.'}
        {props.meta.imageGeneration && ' When no stock photo passes the AI\'s look, one is drawn instead.'}
        {props.meta.imageUsage?.exhausted && ' Today\'s drawing allowance is used up, so "Generate" finds a stock photo instead.'}
      </p>
      {busy && <p className="muted">{WORKING[busy]}</p>}

      <div style={{ display: 'flex', gap: 12, marginTop: 18 }}>
        <button className="btn btn-big" onClick={props.onBack} disabled={locked}>
          Back
        </button>
      </div>
      {error && <div className="error" style={{ marginTop: 16 }}>{error}</div>}
    </Onboarding>
  )
}
