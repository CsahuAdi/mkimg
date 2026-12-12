import { useEffect, useMemo, useState } from 'react'
import { api, type Meta, type ProjectView } from '../api'
import { buildScene, defaultPlan, getStyle, Scene, type Brief } from '../engine'
import { pagePx, ScenePreview } from '../ScenePreview'
import { Onboarding } from './Onboarding'

const BLURBS: Record<string, string> = {
  'editorial-warm': 'Serif headings, cream paper, dotted price leaders',
  'street-bold': 'Condensed capitals on near-black, bright prices',
  'clean-modern': 'Geometric sans on white, thin rules, one accent',
}

/**
 * Screen 2: each style previewed with the owner's own menu. The previews use the rule-based
 * layout at the style's own sizes, built in the browser, so they appear at once and cost nothing.
 */
export function PickLook(props: { meta: Meta; brief: Brief; onBack: () => void; onCreated: (view: ProjectView) => void; onHome: () => void }) {
  const { brief } = props
  const [style, setStyle] = useState<string>(brief.style)
  const [ai, setAi] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const format = brief.formats.includes('a4') ? 'a4' : brief.formats[0]!

  const previews = useMemo(() => {
    const out: Record<string, Scene | undefined> = {}
    for (const s of props.meta.styles) {
      try {
        const plan = defaultPlan(brief.menu, format, s.id, brief.menuUrl ? { qrUrl: brief.menuUrl } : {})
        // Built input leaves defaults (placement, ownership) to the schema, as the server's planner does.
        out[s.id] = Scene.parse(buildScene({ menu: brief.menu, format, style: getStyle(s.id), plan, qrUrl: brief.menuUrl }))
      } catch {
        out[s.id] = undefined
      }
    }
    return out
  }, [brief, format, props.meta.styles])

  // The instant previews above use the style's own sizes; the server fits each one, as the real design will be.
  const [fitted, setFitted] = useState<Record<string, Scene | null>>()
  useEffect(() => {
    let live = true
    api.previews(brief.menu, format, brief.menuUrl).then((r) => live && setFitted(r.scenes), () => undefined)
    return () => {
      live = false
    }
  }, [brief, format])

  const create = async () => {
    setBusy(true)
    setError(undefined)
    try {
      // What the content came from goes with it, so later changes asked for in words are checked against it.
      const source = { text: brief.input ?? '', pages: (brief.sources ?? []).map((s) => ({ title: s.title, url: s.url, content: s.content ?? '' })), requests: brief.requests ?? [] }
      props.onCreated(await api.create({ menu: brief.menu, formats: brief.formats, style, ai, source, ...(brief.menuUrl ? { menuUrl: brief.menuUrl } : {}), ...(brief.picture ? { picture: brief.picture } : {}) }))
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  const styleName = props.meta.styles.find((s) => s.id === style)?.name ?? style
  return (
    <Onboarding step={2} onHome={props.onHome}>
      <h1>Pick a starting look</h1>
      <p className="muted">You can switch style any time, and your own edits stay.</p>
      <div className="looks">
        {props.meta.styles.map((s) => {
          const scene = fitted?.[s.id] ?? previews[s.id]
          const scale = scene ? Math.min(352 / pagePx(scene).h, 300 / pagePx(scene).w) : 1
          return (
            <button key={s.id} className="look" aria-pressed={style === s.id} onClick={() => setStyle(s.id)}>
              <div className="look-preview">{scene ? <ScenePreview menu={brief.menu} scene={scene} scale={scale} /> : <span className="faint">No preview</span>}</div>
              <strong>{s.name}</strong>
              <p className="faint" style={{ marginTop: 4 }}>
                {BLURBS[s.id]}
              </p>
            </button>
          )
        })}
      </div>
      <label className="toggle" style={{ marginBottom: 18 }}>
        <input type="checkbox" checked={ai} disabled={!props.meta.ai} onChange={(e) => setAi(e.target.checked)} />
        Let the AI plan and review each layout <span className="faint">(slower: a few Gemini requests per format)</span>
      </label>
      <div style={{ display: 'flex', gap: 12 }}>
        <button className="btn btn-big" onClick={props.onBack} disabled={busy}>
          Back
        </button>
        <button className="btn btn-primary btn-big" onClick={create} disabled={busy}>
          {busy ? `Designing ${brief.formats.length} formats…` : `Use ${styleName}`}
        </button>
      </div>
      {error && <div className="error" style={{ marginTop: 16 }}>{error}</div>}
    </Onboarding>
  )
}
