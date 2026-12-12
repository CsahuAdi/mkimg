import { useEffect, useState } from 'react'
import { assetUrl, type Meta } from '../api'
import { LAYOUT_NAMES, nodeName } from '../describe'
import { autoDecor, autoDivider, DECOR_IDS, DECOR_NAMES, decorSvg, DIVIDER_NAMES, DIVIDER_ORNAMENTS, type DecorId, type DividerOrnament } from '../engine'
import { checkPlan, compositionsFor, defaultPlan, describeSnapped, getStyle, isBackgroundNode, kindOf, type CompositionId, patternSvg, storeId, svgDataUrl, type Asset, type EditorAction, type PatternId, type Project, type Rect, type Scene } from '../engine'
import { ImagePicker } from './ImagePicker'

/** What the AI may still change on each kind of element, beside what the owner has set. */
const AI_MAY: Record<string, string[]> = {
  image: ['Image', 'Colour grade', 'Crop'],
  text: ['Text size', 'Line height'],
  'item-list': ['List style', 'Columns', 'Text size'],
  group: ['Spacing', 'Text size'],
  qr: ['Colour'],
  shape: ['Colour'],
  divider: ['Colour'],
}
const OWNED: Record<string, string> = { position: 'Position', size: 'Size', fontSize: 'Text size' }

export function Properties(props: {
  meta: Meta
  project: Project
  scene: Scene
  selected?: string
  box?: Rect
  onMove: (rect: Rect) => void
  onReset: () => void
  act: (action: EditorAction) => void
}) {
  const { scene, selected, box } = props
  const node = selected ? scene.nodes[selected] : undefined
  if (!selected || !node) {
    return (
      <aside className="panel panel-right">
        <div className="panel-head">
          <h2>Properties</h2>
        </div>
        <p className="empty">Select something on the page to move it, resize it or see what it snapped to. Drag with Alt held to place it without snapping.</p>
        <div className="props">
          <Layout project={props.project} scene={scene} act={props.act} />
          <Colours project={props.project} scene={scene} act={props.act} />
          <Background meta={props.meta} project={props.project} scene={scene} act={props.act} />
          <Ornaments project={props.project} scene={scene} act={props.act} />
        </div>
      </aside>
    )
  }
  const manual = node.placement === 'manual'
  const rect = manual && node.frame ? node.frame : box
  const name = nodeName(scene, props.project.menu, selected)
  const snappedText = manual ? describeSnapped(node.snapped, (id) => nodeName(scene, props.project.menu, id).toLowerCase()) : undefined
  const mine = node.userSet.map((p) => OWNED[p] ?? p)
  const aiMay = (AI_MAY[node.type] ?? []).filter((p) => !mine.includes(p))
  const unit = scene.canvas.unit

  return (
    <aside className="panel panel-right">
      <div className="panel-head">
        <h2>{name}</h2>
      </div>
      <div className="props">
        <div>
          <div className="label" style={{ marginBottom: 8 }}>
            Placement
          </div>
          <div className="seg">
            <button aria-pressed={!manual} onClick={() => manual && props.onReset()}>
              Auto
            </button>
            <button aria-pressed={manual} disabled={!manual} title={manual ? undefined : 'Drag or resize it on the page to place it by hand'}>
              Manual
            </button>
          </div>
          {manual && (
            <div className="notice" style={{ marginTop: 10 }}>
              You moved or resized this. Style changes and redesigns will keep it where it is.
            </div>
          )}
        </div>

        {rect && (
          <div>
            <div className="grid2">
              <Num label="X" value={rect.x} unit={unit} onCommit={(x) => props.onMove({ ...rect, x })} />
              <Num label="Y" value={rect.y} unit={unit} onCommit={(y) => props.onMove({ ...rect, y })} />
              <Num label="W" value={rect.w} unit={unit} min={1} onCommit={(w) => props.onMove({ ...rect, w })} />
              <Num label="H" value={rect.h} unit={unit} min={1} onCommit={(h) => props.onMove({ ...rect, h })} />
            </div>
            {snappedText && (
              <p className="faint" style={{ marginTop: 8, fontSize: 13 }}>
                {snappedText}
              </p>
            )}
            {manual && (
              <button className="link" style={{ marginTop: 10 }} onClick={props.onReset}>
                Reset to auto layout
              </button>
            )}
          </div>
        )}

        <div className="owners">
          <div className="label">Who can change what</div>
          <div>
            <span className="faint" style={{ width: 92 }}>
              Yours
            </span>
            {mine.length ? mine.map((p) => <span key={p} className="tag tag-mine">{p}</span>) : <span className="faint">Nothing yet</span>}
          </div>
          <div>
            <span className="faint" style={{ width: 92 }}>
              AI may change
            </span>
            {aiMay.map((p) => (
              <span key={p} className="tag">
                {p}
              </span>
            ))}
          </div>
        </div>

        {node.type === 'image' && <Photo meta={props.meta} project={props.project} scene={scene} assetKey={node.asset} box={box} act={props.act} />}
      </div>
    </aside>
  )
}

/** A number field in the canvas unit: typing a position places the element by hand. */
function Num(props: { label: string; value: number; unit: string; min?: number; onCommit: (v: number) => void }) {
  const shown = (Math.round(props.value * 10) / 10).toString()
  const [draft, setDraft] = useState(shown)
  useEffect(() => setDraft(shown), [shown])
  const commit = () => {
    const v = Number(draft)
    if (!Number.isFinite(v) || (props.min !== undefined && v < props.min) || draft === shown) return setDraft(shown)
    props.onCommit(v)
  }
  return (
    <label className="field">
      <span>{props.label}</span>
      <input value={draft} inputMode="decimal" onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      <span style={{ width: 'auto' }}>{props.unit}</span>
    </label>
  )
}

const aspectOf = (w: number, h: number): 'wide' | 'tall' | 'square' => (w / h > 1.2 ? 'wide' : w / h < 0.83 ? 'tall' : 'square')

/** Where an asset came from, in the owner's words. */
function describeAsset(asset: Asset | undefined): string {
  if (!asset || asset.src.startsWith('placeholder:')) return 'A placeholder: add your own photo.'
  if (asset.src.startsWith('pattern:')) return 'A pattern, drawn in the design\'s colours'
  if (asset.licence === 'user-owned') return 'Your upload'
  if (asset.licence === 'generated') return 'Drawn by the AI for this design, marked as generated in the credits'
  return asset.credit ? `Stock photo. Credit: ${asset.credit}` : 'Stock photo (public domain)'
}

/** The photo in every format with a photo slot: replace it, remove it, or say where to crop around. */
function Photo(props: { meta: Meta; project: Project; scene: Scene; assetKey: string; box?: Rect; act: (a: EditorAction) => void }) {
  const [picking, setPicking] = useState(false)
  const asset = props.scene.assets[props.assetKey]
  const id = asset ? storeId(asset.src) : undefined
  // Only the main photo is shared across formats; backgrounds are set from the page.
  if (props.assetKey !== 'hero') {
    return (
      <div>
        <div className="label" style={{ marginBottom: 8 }}>
          Image
        </div>
        <p className="faint" style={{ fontSize: 13 }}>
          {describeAsset(asset)}
        </p>
      </div>
    )
  }
  return (
    <div>
      <div className="label" style={{ marginBottom: 8 }}>
        Photo
      </div>
      <p className="faint" style={{ fontSize: 13 }}>
        {describeAsset(asset)}
      </p>
      {picking ? (
        <ImagePicker
          projectId={props.project.id}
          aspect={props.box ? aspectOf(props.box.w, props.box.h) : 'wide'}
          query={props.project.picture ?? props.project.menu.title}
          draw={{ available: props.meta.imageGeneration, ...(props.project.picture ? { subject: props.project.picture } : {}), ...(props.meta.imageUsage ? { usage: props.meta.imageUsage } : {}) }}
          onPick={(a) => {
            setPicking(false)
            props.act({ type: 'set-photo', asset: a })
          }}
          onCancel={() => setPicking(false)}
        />
      ) : (
        <div className="row-buttons">
          <button className="btn btn-small" onClick={() => setPicking(true)}>
            {id ? 'Replace' : 'Add a photo'}
          </button>
          {id && (
            <button className="btn btn-small" onClick={() => props.act({ type: 'set-photo', asset: null })}>
              Remove
            </button>
          )}
        </div>
      )}
      {id && asset && !picking && <Focal src={assetUrl(id)} focal={asset.focal} onChange={(focal) => props.act({ type: 'set-focal', key: 'hero', focal })} />}
    </div>
  )
}

/** This format's layout: the one the design chose, or one the owner picks, which later changes keep. */
function Layout(props: { project: Project; scene: Scene; act: (a: EditorAction) => void }) {
  const { scene } = props
  const { menu, style } = props.project
  const format = scene.format as 'a4'
  const qr = Object.values(scene.nodes).find((n) => n.type === 'qr')
  const qrUrl = qr?.type === 'qr' ? qr.url : undefined
  // Only layouts that can hold this content: a photo band leaves no room for a chart, a band needs an offer.
  const options = compositionsFor(format, style, kindOf(menu).layout).filter((composition) => {
    try {
      return checkPlan(menu, format, style, defaultPlan(menu, format, style, { composition, ...(qrUrl ? { qrUrl } : {}) }), qrUrl).length === 0
    } catch {
      return false
    }
  })
  if (options.length < 2 && !scene.chosen?.composition) return null
  return (
    <div>
      <div className="label" style={{ marginBottom: 8 }}>
        Layout
      </div>
      <select
        className="input"
        value={scene.chosen?.composition ?? ''}
        onChange={(e) => props.act({ type: 'set-layout', format: scene.format, composition: (e.target.value || null) as CompositionId | null })}
      >
        <option value="">Automatic</option>
        {options.map((id) => (
          <option key={id} value={id}>
            {LAYOUT_NAMES[id] ?? id}
          </option>
        ))}
      </select>
      <p className="faint" style={{ fontSize: 12.5, marginTop: 6 }}>
        For this format only. Elements you placed by hand stay where they are.
      </p>
    </div>
  )
}

/** The page, text and accent colours of every format; the checks flag text that loses its contrast. */
function Colours(props: { project: Project; scene: Scene; act: (a: EditorAction) => void }) {
  const { scene } = props
  const style = getStyle(scene.style.id)
  const saved = { paper: style.palette.paper, ink: style.palette.ink, accent: style.palette.accent, ...scene.style.overrides }
  const [draft, setDraft] = useState<Partial<typeof saved>>({})
  // A colour picker reports every step of a drag: the change is sent once it settles.
  useEffect(() => {
    const changed = Object.entries(draft).filter(([k, v]) => v && v.toLowerCase() !== saved[k as keyof typeof saved].toLowerCase())
    if (!changed.length) return
    const t = setTimeout(() => {
      props.act({ type: 'set-colours', ...Object.fromEntries(changed) })
      setDraft({})
    }, 450)
    return () => clearTimeout(t)
  }, [draft]) // eslint-disable-line react-hooks/exhaustive-deps
  const names = { paper: 'Page', ink: 'Text', accent: 'Accent' } as const
  const own = Object.keys(scene.style.overrides).length > 0
  return (
    <div>
      <div className="label" style={{ marginBottom: 8 }}>
        Colours
      </div>
      <div className="colours">
        {(Object.keys(names) as (keyof typeof names)[]).map((k) => (
          <label key={k}>
            {names[k]}
            <input type="color" value={draft[k] ?? saved[k]} onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value.toUpperCase() }))} />
          </label>
        ))}
      </div>
      {own && (
        <button className="link" style={{ marginTop: 8, fontSize: 13 }} onClick={() => props.act({ type: 'set-colours', paper: null, ink: null, accent: null })}>
          Back to the style's colours
        </button>
      )}
    </div>
  )
}

/** Click the part of the photo that must stay in view when it is cropped. */
function Focal(props: { src: string; focal: [number, number]; onChange: (f: [number, number]) => void }) {
  const [fx, fy] = props.focal
  return (
    <div style={{ marginTop: 12 }}>
      <div className="label" style={{ marginBottom: 6 }}>
        Keep in view
      </div>
      <button
        className="focal"
        title="Click the part that must stay in view when the photo is cropped"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          const round = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 100) / 100
          props.onChange([round((e.clientX - r.left) / r.width), round((e.clientY - r.top) / r.height)])
        }}
      >
        <img src={props.src} alt="" />
        <span className="focal-dot" style={{ left: `${fx * 100}%`, top: `${fy * 100}%` }} />
      </button>
    </div>
  )
}

/**
 * A pattern as a swatch. On a page it is quiet on purpose; at thumbnail size that quiet reads as blank,
 * so the swatch draws it stronger (the page gets the real thing).
 */
function swatch(id: PatternId, palette: { paper: string; ink: string; accent: string }): string {
  const svg = patternSvg(id, { paper: palette.paper, ink: palette.ink, accent: palette.accent }, 96, 120)
  return svgDataUrl(svg.replace(/opacity="([\d.]+)"/g, (_, v: string) => `opacity="${Math.min(1, Number(v) * 3)}"`))
}

/** A background behind every page of every format: a pattern in the design's colours, or an image under a wash. */
/** Ornaments drawn in the page's colours: a decor in the margin of every page, and the dividers' motif. */
function Ornaments(props: { project: Project; scene: Scene; act: (a: EditorAction) => void }) {
  const { scene, project } = props
  const style = getStyle(scene.style.id)
  const palette = { ...style.palette, ...scene.style.overrides }
  const ruled = autoDecor(project.menu)
  const page = scene.decor?.page ?? ruled
  const divider = scene.decor?.divider
  const hasDivider = Object.values(project.scenes).some((s) => Object.values(s.nodes).some((n) => n.type === 'divider' && n.orientation === 'horizontal'))
  const vars = { '--ms-paper': palette.paper, '--ms-accent': palette.accent, '--ms-ink': palette.ink, background: palette.paper } as React.CSSProperties
  return (
    <div>
      <div className="label" style={{ marginBottom: 8 }}>
        Ornaments
      </div>
      <div className="swatches" role="group" aria-label="Page ornament">
        {DECOR_IDS.map((id: DecorId) => (
          <button
            key={id}
            className={`swatch${id === 'none' ? ' swatch-none' : ' decor-swatch'}`}
            aria-pressed={page === id}
            title={`${DECOR_NAMES[id]}${id === ruled && !scene.decor?.page ? ' (chosen for this design)' : ''}`}
            style={id === 'none' ? undefined : vars}
            onClick={() => page !== id && props.act({ type: 'set-decor', page: id })}
          >
            {id === 'none' ? 'None' : <span dangerouslySetInnerHTML={{ __html: decorSvg(id, scene.canvas.w, scene.canvas.h, scene.canvas.grid.margin * 1.6) }} />}
          </button>
        ))}
      </div>
      <p className="faint" style={{ fontSize: 13, marginTop: 8 }}>
        {scene.decor?.page ? (
          <button className="link" onClick={() => props.act({ type: 'set-decor', page: null })}>
            Let the design choose
          </button>
        ) : (
          'In the margin of every page, in your colours. Chosen for this design until you pick one.'
        )}
      </p>
      {hasDivider && (
        <>
          <div className="label" style={{ margin: "14px 0 8px" }}>
            Dividers
          </div>
          <select
            className="input"
            aria-label="Divider ornament"
            value={divider ?? 'auto'}
            onChange={(e) => props.act({ type: 'set-decor', divider: e.target.value === 'auto' ? null : (e.target.value as DividerOrnament) })}
          >
            <option value="auto">Style's own ({DIVIDER_NAMES[autoDivider(scene.style.id)].toLowerCase()})</option>
            {DIVIDER_ORNAMENTS.map((d) => (
              <option key={d} value={d}>
                {DIVIDER_NAMES[d]}
              </option>
            ))}
          </select>
        </>
      )}
    </div>
  )
}

function Background(props: { meta: Meta; project: Project; scene: Scene; act: (a: EditorAction) => void }) {
  const { scene } = props
  const [picking, setPicking] = useState(false)
  const current = scene.assets.background
  const node = Object.values(scene.nodes).find(isBackgroundNode)
  const savedWash = node?.type === 'image' ? (node.wash ?? 0) : 0
  const [wash, setWash] = useState(savedWash)
  useEffect(() => setWash(savedWash), [savedWash])
  const style = getStyle(scene.style.id)
  const palette = { ...style.palette, ...scene.style.overrides }
  const set = (asset: Asset | null, w?: number) => props.act({ type: 'set-background', asset, ...(w === undefined ? {} : { wash: w }) })
  const pattern = (id: string): Asset => ({ src: `pattern:${id}`, licence: 'generated', focal: [0.5, 0.5], ops: [] })
  const isImage = current && !current.src.startsWith('pattern:')
  return (
    <div>
      <div className="label" style={{ marginBottom: 8 }}>
        Background
      </div>
      <div className="swatches" role="group" aria-label="Background pattern">
        <button className="swatch swatch-none" aria-pressed={!current} title="Plain paper" onClick={() => current && set(null)}>
          None
        </button>
        {props.meta.patterns.map((p) => (
          <button key={p.id} className="swatch" aria-pressed={current?.src === `pattern:${p.id}`} title={p.name} onClick={() => set(pattern(p.id))}>
            <img alt={p.name} src={swatch(p.id as PatternId, palette)} />
          </button>
        ))}
      </div>
      {isImage && (
        <p className="faint" style={{ fontSize: 13, marginTop: 8 }}>
          {describeAsset(current)}
        </p>
      )}
      {picking ? (
        <ImagePicker
          projectId={props.project.id}
          aspect={aspectOf(scene.canvas.w, scene.canvas.h)}
          generate={{ available: props.meta.imageGeneration }}
          onPick={(a) => {
            setPicking(false)
            set(a)
          }}
          onCancel={() => setPicking(false)}
        />
      ) : (
        <button className="btn btn-small" style={{ marginTop: 10 }} onClick={() => setPicking(true)}>
          {isImage ? 'Change image' : 'Use an image'}
        </button>
      )}
      {current && (
        <label className="wash">
          <span>Fade</span>
          <input
            type="range"
            min={0}
            max={0.95}
            step={0.05}
            value={wash}
            onChange={(e) => setWash(Number(e.target.value))}
            onPointerUp={() => wash !== savedWash && set(current, wash)}
            onKeyUp={() => wash !== savedWash && set(current, wash)}
          />
          <span className="faint">{Math.round(wash * 100)}%</span>
        </label>
      )}
      <p className="faint" style={{ fontSize: 12.5, marginTop: 8 }}>
        On every page of every format. Text keeps its contrast: the checks run over the background.
      </p>
    </div>
  )
}
