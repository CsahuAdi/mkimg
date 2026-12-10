import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { snapLines, snapRect, type Handle, type MenuDocument, type Rect, type Scene, type SnapLine, isBackgroundNode } from '../engine'
import { pagePx, ScenePreview } from '../ScenePreview'

interface Drag {
  id: string
  handle: Handle
  start: Rect
  x0: number
  y0: number
  rect: Rect
  snapped: string[]
  guides: SnapLine[]
  moved: boolean
}

const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
const SNAP_PX = 6

/** Elements the owner can pick and move: the page's top-level nodes (a group moves its children with it). */
export function topLevelIds(scene: Scene, page = 0): string[] {
  const grouped = new Set(Object.values(scene.nodes).flatMap((n) => (n.type === 'group' ? n.children : [])))
  // A background is picked from the page's properties, not by clicking: it would catch every click on empty paper.
  return Object.keys(scene.nodes).filter((id) => !grouped.has(id) && (scene.nodes[id]!.page ?? 0) === page && !isBackgroundNode(scene.nodes[id]!))
}

export function Canvas(props: {
  menu: MenuDocument
  scene: Scene
  scale: number
  /** The page of a page sequence being edited. */
  page?: number
  selected?: string
  snap: boolean
  showGrid: boolean
  onSelect: (id: string | undefined) => void
  onMove: (id: string, rect: Rect, snapped: string[]) => void
  onMeasured?: (boxes: Record<string, Rect>) => void
}) {
  const { scene, scale } = props
  const frame = useRef<HTMLIFrameElement>(null)
  const [boxes, setBoxes] = useState<Record<string, Rect>>({})
  const [hover, setHover] = useState<string>()
  const [drag, setDrag] = useState<Drag>()
  const { w, h, unitPx } = pagePx(scene)
  const k = unitPx * scale // screen px per canvas unit
  const pageIndex = props.page ?? 0
  const ids = useMemo(() => topLevelIds(scene, pageIndex), [scene, pageIndex])

  const measure = useCallback(() => {
    const doc = frame.current?.contentDocument
    const page = doc?.querySelector(`.ms-page[data-page="${pageIndex}"]`) ?? doc?.querySelector('.ms-page')
    if (!doc || !page) return
    const origin = page.getBoundingClientRect()
    const out: Record<string, Rect> = {}
    for (const id of ids) {
      const el = doc.querySelector(`[data-node-id="${CSS.escape(id)}"]`)
      if (!el) continue
      const r = el.getBoundingClientRect()
      out[id] = { x: (r.left - origin.left) / unitPx, y: (r.top - origin.top) / unitPx, w: r.width / unitPx, h: r.height / unitPx }
    }
    setBoxes(out)
    props.onMeasured?.(out)
  }, [ids, unitPx, props, pageIndex])

  const onLoad = () => {
    const doc = frame.current?.contentDocument
    if (!doc) return
    measure()
    // Measure again once the real fonts are in: text boxes change size when they swap.
    doc.fonts.ready.then(measure)
  }

  // A design change re-renders the iframe; until it loads, keep the last boxes.
  useEffect(() => setDrag(undefined), [scene])

  const point = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k }
  }

  const hit = (p: { x: number; y: number }) => {
    const inside = ids.filter((id) => {
      const b = boxes[id]
      return b && p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h
    })
    // Hand-placed elements sit on top; otherwise the smallest element under the pointer.
    inside.sort((a, b) => {
      const ma = scene.nodes[a]!.placement === 'manual' ? 0 : 1
      const mb = scene.nodes[b]!.placement === 'manual' ? 0 : 1
      return ma - mb || boxes[a]!.w * boxes[a]!.h - boxes[b]!.w * boxes[b]!.h
    })
    return inside[0]
  }

  const begin = (e: React.PointerEvent, id: string, handle: Handle) => {
    const start = boxes[id]
    if (!start) return
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
    const overlay = (e.currentTarget as HTMLElement).closest('.overlay') as HTMLElement
    overlay.setPointerCapture(e.pointerId)
    setDrag({ id, handle, start, x0: e.clientX, y0: e.clientY, rect: start, snapped: [], guides: [], moved: false })
  }

  const onDown = (e: React.PointerEvent) => {
    const id = hit(point(e))
    props.onSelect(id)
    if (id) begin(e, id, 'move')
  }

  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag) {
      setHover(hit(point(e)))
      return
    }
    const dx = (e.clientX - drag.x0) / k
    const dy = (e.clientY - drag.y0) / k
    const moved = drag.moved || Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 3
    const s = drag.start
    const min = 4 / k
    let r: Rect = { ...s }
    if (drag.handle === 'move') r = { ...s, x: s.x + dx, y: s.y + dy }
    else {
      if (drag.handle.includes('w')) r = { ...r, x: Math.min(s.x + dx, s.x + s.w - min), w: Math.max(min, s.w - dx) }
      if (drag.handle.includes('e')) r = { ...r, w: Math.max(min, s.w + dx) }
      if (drag.handle.includes('n')) r = { ...r, y: Math.min(s.y + dy, s.y + s.h - min), h: Math.max(min, s.h - dy) }
      if (drag.handle.includes('s')) r = { ...r, h: Math.max(min, s.h + dy) }
    }
    let snapped: string[] = []
    let guides: SnapLine[] = []
    if (props.snap && !e.altKey) {
      const others = Object.fromEntries(Object.entries(boxes).filter(([id]) => id !== drag.id))
      const res = snapRect(r, drag.handle, snapLines(scene.canvas, others), SNAP_PX / k)
      r = res.rect
      snapped = res.snapped
      guides = res.guides
    }
    setDrag({ ...drag, rect: r, snapped, guides, moved })
  }

  const onUp = () => {
    if (!drag) return
    if (drag.moved) {
      const r = drag.rect
      const round = (v: number) => Math.round(v * 10) / 10
      props.onMove(drag.id, { x: round(r.x), y: round(r.y), w: round(r.w), h: round(r.h) }, drag.snapped)
      setBoxes({ ...boxes, [drag.id]: r })
    }
    setDrag(undefined)
  }

  const sel = props.selected
  const selRect = sel ? (drag?.id === sel ? drag.rect : boxes[sel]) : undefined
  const unit = scene.canvas.unit
  const grid = scene.canvas.grid
  const colW = (scene.canvas.w - 2 * grid.margin - (grid.cols - 1) * grid.gutter) / grid.cols

  return (
    <div className="page-wrap" style={{ width: w * scale, height: h * scale }}>
      <ScenePreview ref={frame} menu={props.menu} scene={scene} scale={scale} page={pageIndex} onLoad={onLoad} />
      <div className="overlay" onPointerDown={onDown} onPointerMove={onPointerMove} onPointerUp={onUp} onPointerLeave={() => setHover(undefined)}>
        {props.showGrid &&
          Array.from({ length: grid.cols }, (_, i) => <div key={i} className="grid-col" style={{ left: (grid.margin + i * (colW + grid.gutter)) * k, width: colW * k }} />)}
        {hover && hover !== sel && boxes[hover] && <div className="box hover" style={place(boxes[hover]!, k)} />}
        {selRect && (
          <div className="box selected" style={place(selRect, k)}>
            {HANDLES.map((hd) => (
              <div key={hd} className="handle" style={{ ...handlePos(hd), cursor: `${hd}-resize` }} onPointerDown={(e) => begin(e, sel!, hd)} />
            ))}
            <div className="badge">
              {fmt(selRect.w)} × {fmt(selRect.h)} {unit}
            </div>
          </div>
        )}
        {drag?.guides.map((g, i) => (
          <div key={i} className="guide" style={g.axis === 'x' ? { left: g.at * k, top: 0, bottom: 0, width: 1 } : { top: g.at * k, left: 0, right: 0, height: 1 }} />
        ))}
      </div>
    </div>
  )
}

const place = (r: Rect, k: number) => ({ left: r.x * k, top: r.y * k, width: r.w * k, height: r.h * k })
const fmt = (v: number) => (Math.round(v * 10) / 10).toString()

function handlePos(h: Handle): React.CSSProperties {
  const at = (v: 'start' | 'mid' | 'end') => (v === 'start' ? -5 : v === 'mid' ? 'calc(50% - 4.5px)' : 'calc(100% - 4px)')
  const x = h.includes('w') ? 'start' : h.includes('e') ? 'end' : 'mid'
  const y = h.includes('n') ? 'start' : h.includes('s') ? 'end' : 'mid'
  return { left: at(x), top: at(y) }
}
