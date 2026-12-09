import { useEffect, useState } from 'react'
import { nodeName } from '../describe'
import { describeSnapped, type Project, type Rect, type Scene } from '../engine'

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

export function Properties(props: { project: Project; scene: Scene; selected?: string; box?: Rect; onMove: (rect: Rect) => void; onReset: () => void }) {
  const { scene, selected, box } = props
  const node = selected ? scene.nodes[selected] : undefined
  if (!selected || !node) {
    return (
      <aside className="panel panel-right">
        <div className="panel-head">
          <h2>Properties</h2>
        </div>
        <p className="empty">Select something on the page to move it, resize it or see what it snapped to. Drag with Alt held to place it without snapping.</p>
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

        {node.type === 'image' && (
          <div>
            <div className="label" style={{ marginBottom: 8 }}>
              Image
            </div>
            <p className="faint" style={{ fontSize: 13 }}>
              {scene.assets[node.asset]?.src.startsWith('placeholder:') ? 'A placeholder: add your own photo.' : scene.assets[node.asset]?.licence === 'user-owned' ? 'Your upload' : 'Stock photo'}
            </p>
            <button className="btn btn-small" style={{ marginTop: 8 }} disabled title="Uploads and stock search come next in this phase">
              Replace
            </button>
          </div>
        )}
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
