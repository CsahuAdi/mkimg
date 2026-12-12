import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, type Meta, type ProjectView } from '../api'
import { formatName, issueText } from '../describe'
import { focusLabel, focusOf, suggestionsFor, type EditorAction, type Rect, type Scene } from '../engine'
import { Logo } from '../screens/Onboarding'
import { pagePx } from '../ScenePreview'
import { AskBar } from './AskBar'
import { Canvas } from './Canvas'
import { MenuPanel } from './MenuPanel'
import { Properties } from './Properties'

export function Workspace(props: { meta: Meta; initial: ProjectView; onHome: () => void }) {
  const [view, setView] = useState(props.initial)
  const [picked, setFormat] = useState(props.initial.project.formats[0]!)
  const [pageAt, setPage] = useState(0)
  const [selected, setSelected] = useState<string>()
  const [boxes, setBoxes] = useState<Record<string, Rect>>({})
  const [pending, setPending] = useState(0)
  const [toast, setToast] = useState<{ text: string; error?: boolean }>()
  const [snap, setSnap] = useState(true)
  const [grid, setGrid] = useState(false)
  const [zoom, setZoom] = useState<number | 'fit'>('fit')
  const [stageSize, setStageSize] = useState({ w: 800, h: 600 })
  // While a move is saving, show it where the owner dropped it.
  const [optimistic, setOptimistic] = useState<Scene>()
  const stage = useRef<HTMLDivElement>(null)

  const { project, issues } = view
  // A format the owner removed (or an undo took away) falls back to the first.
  const format = project.formats.includes(picked) ? picked : project.formats[0]!
  const scene = optimistic ?? project.scenes[format]!
  const pages = scene.pages ?? 1
  const pageIndex = Math.min(pageAt, pages - 1)
  const maxPages = props.meta.formats.find((f) => f.id === format)?.maxPages ?? 1

  useLayoutEffect(() => {
    const el = stage.current
    if (!el) return
    const ro = new ResizeObserver(() => setStageSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const page = pagePx(scene)
  const fit = Math.min((stageSize.w - 80) / page.w, (stageSize.h - 68) / page.h)
  const scale = zoom === 'fit' ? Math.max(0.1, fit) : zoom

  const say = useCallback((text: string, error = false) => {
    setToast({ text, error })
    setTimeout(() => setToast((t) => (t?.text === text ? undefined : t)), error ? 6000 : 3000)
  }, [])

  const act = useCallback(
    async (action: EditorAction) => {
      setPending((n) => n + 1)
      try {
        const next = await api.act(project.id, action)
        setView(next)
        if (action.type === 'add-format' && next.project.formats.includes(action.format)) {
          setFormat(action.format)
          setPage(0)
        }
        if (next.notes?.length) say(next.notes.join('. '))
        else if (action.type === 'add-format') say(`Added the ${formatName(action.format, next.project.menu.kind)}`)
        else if (next.relaid?.length) say(next.relaid.length === 1 ? 'Laid out again' : `All ${next.relaid.length} formats laid out again`)
      } catch (err) {
        say((err as Error).message, true)
      } finally {
        setOptimistic(undefined)
        setPending((n) => n - 1)
      }
    },
    [project.id, say],
  )

  // What a request is about: the selection, as the content it shows.
  const focus = selected && project.scenes[format] ? focusOf(project.scenes[format]!, project.menu, selected) : []
  const scope = focusLabel(focus, project.menu)
  const suggestions = suggestionsFor(project.menu, project.formats, focus, { search: props.meta.search })

  // A change asked for in words: one undo step, listed under the box.
  const ask = async (request: string) => {
    setPending((n) => n + 1)
    try {
      const next = await api.ask(project.id, request, focus.length && selected ? { format, node: selected } : undefined)
      setView(next)
      // A selection that the change took away is let go.
      if (selected && !next.project.scenes[format]?.nodes[selected]) setSelected(undefined)
      const added = next.project.formats.find((f) => !project.formats.includes(f))
      if (added) {
        setFormat(added)
        setPage(0)
      }
      return { changes: next.changes, reply: next.reply, notes: next.notes ?? [], found: next.found }
    } finally {
      setPending((n) => n - 1)
    }
  }

  const move = (id: string, rect: Rect, snapped: string[]) => {
    const node = scene.nodes[id]!
    setOptimistic({ ...scene, nodes: { ...scene.nodes, [id]: { ...node, placement: 'manual', frame: { ...rect, rotation: 0 } } } })
    act({ type: 'move-node', format, node: id, rect, snapped })
  }

  // What the new design opened with (its stock photo, say) is told once.
  useEffect(() => {
    if (props.initial.notes?.length) say(props.initial.notes.join('. '))
  }, [props.initial, say])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest('input, textarea, select')
      if (typing) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        act({ type: e.shiftKey ? 'redo' : 'undo' })
      } else if (e.key === 'Escape') setSelected(undefined)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [act])

  const exportAll = async () => {
    setPending((n) => n + 1)
    const started = performance.now()
    try {
      const res = await fetch(api.exportUrl(project.id))
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Export failed')
      const blob = await res.blob()
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `${project.name.replace(/[^\w\- ]+/g, '').trim() || 'design'}.zip`
      a.click()
      URL.revokeObjectURL(a.href)
      say(`Exported ${project.formats.length} formats in ${((performance.now() - started) / 1000).toFixed(1)} s`)
    } catch (err) {
      say((err as Error).message, true)
    } finally {
      setPending((n) => n - 1)
    }
  }

  // Issues across every format, this one first: the owner sees a table tent problem from the A4 view.
  const pills = [format, ...project.formats.filter((f) => f !== format)].flatMap((f) => (issues[f] ?? []).map((i) => ({ format: f, issue: i })))
  const count = (f: string) => issues[f]?.length ?? 0

  return (
    <div className="ws">
      <header className="topbar">
        <Logo onClick={props.onHome} />
        <span className="faint">/</span>
        <span className="name" title={project.name}>
          {project.name}
        </span>
        <nav className="tabs" role="tablist">
          {project.formats.map((f) => (
            <button
              key={f}
              role="tab"
              aria-selected={f === format}
              onClick={() => {
                setFormat(f)
                setPage(0)
                setSelected(undefined)
              }}
            >
              {formatName(f, project.menu.kind)}
              {count(f) > 0 && <span className="dot" title={`${count(f)} to check`} />}
              {project.formats.length > 1 && (
                <span
                  className="tab-close"
                  role="button"
                  title={`Remove the ${formatName(f, project.menu.kind)}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    if (confirm(`Remove the ${formatName(f, project.menu.kind)} from this project? Undo brings it back.`)) act({ type: 'remove-format', format: f })
                  }}
                >
                  ×
                </span>
              )}
            </button>
          ))}
        </nav>
        {props.meta.formats.some((f) => !project.formats.includes(f.id)) && (
          <select className="btn btn-small add-format" value="" disabled={pending > 0} title="Add a format" onChange={(e) => e.target.value && act({ type: 'add-format', format: e.target.value as 'a4' })}>
            <option value="">+ Format</option>
            {props.meta.formats
              .filter((f) => !project.formats.includes(f.id))
              .map((f) => (
                <option key={f.id} value={f.id}>
                  {formatName(f.id, project.menu.kind)}
                </option>
              ))}
          </select>
        )}
        <span className="spacer" />
        {pending > 0 && <span className="busy">Saving…</span>}
        <button className="btn btn-icon" title="Undo (Ctrl+Z)" disabled={!view.canUndo} onClick={() => act({ type: 'undo' })}>
          ↶
        </button>
        <button className="btn btn-icon" title="Redo (Ctrl+Shift+Z)" disabled={!view.canRedo} onClick={() => act({ type: 'redo' })}>
          ↷
        </button>
        <select className="btn" value={project.style} onChange={(e) => act({ type: 'set-style', style: e.target.value as 'editorial-warm' })} title="Style">
          {props.meta.styles.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <button className="btn btn-primary" onClick={exportAll} disabled={pending > 0}>
          Export all
        </button>
      </header>

      <div className="ws-main">
        <MenuPanel project={project} issues={issues} onAction={act} />

        <section className="stage">
          <div className="pills">
            {pills.slice(0, 2).map(({ format: f, issue }) => (
              <div key={issue.key} className="pill">
                <span className="dot" />
                <span>
                  {f !== format && <b>{formatName(f, project.menu.kind)}: </b>}
                  {issueText(project, f, issue)}
                </span>
                {issue.nodeId && (
                  <button
                    className="btn btn-small"
                    onClick={() => {
                      setFormat(f)
                      setPage(project.scenes[f]!.nodes[issue.nodeId!]?.page ?? 0)
                      const top = Object.entries(project.scenes[f]!.nodes).find(([, n]) => n.type === 'group' && n.children.includes(issue.nodeId!))?.[0]
                      setSelected(top ?? issue.nodeId)
                    }}
                  >
                    Show
                  </button>
                )}
                <button className="btn btn-small" onClick={() => act({ type: 'dismiss-issue', key: issue.key })}>
                  Dismiss
                </button>
              </div>
            ))}
            {pills.length > 2 && <div className="pill faint" style={{ paddingRight: 14 }}>and {pills.length - 2} more to check</div>}
          </div>
          <div className="stage-scroll" ref={stage}>
            <Canvas
              menu={project.menu}
              scene={scene}
              scale={scale}
              page={pageIndex}
              selected={selected}
              snap={snap}
              showGrid={grid}
              onSelect={setSelected}
              onMove={move}
              onMeasured={setBoxes}
            />
          </div>
          <AskBar
            onAsk={ask}
            onUndo={() => act({ type: 'undo' })}
            busy={pending > 0}
            scope={scope || undefined}
            onClearScope={() => setSelected(undefined)}
            suggestions={suggestions}
            unavailable={props.meta.ai ? undefined : 'Asking for changes needs a Gemini key in engine/.env'}
            placeholder={scope ? `Ask for a change to ${scope}` : project.menu.blockOrder.length ? `Ask for a change: ${props.meta.search ? '"add a chart of India\'s solar capacity by year"' : '"add a chart of these figures"'}, "make it an event poster", "use dark blue"` : 'Ask for a change: "add Kulfi to desserts at 120", "make it two columns", "add an Instagram story"'}
          />
          <footer className="stage-foot">
            <button className="btn btn-small btn-icon" onClick={() => setZoom(Math.max(0.1, scale / 1.25))} title="Zoom out">
              −
            </button>
            <button className="btn btn-small" onClick={() => setZoom('fit')} title="Fit to screen" style={{ minWidth: 58 }}>
              {Math.round(scale * 100)}%
            </button>
            <button className="btn btn-small btn-icon" onClick={() => setZoom(Math.min(4, scale * 1.25))} title="Zoom in">
              +
            </button>
            {maxPages > 1 && (
              <span className="page-bar" role="group" aria-label="Pages">
                {Array.from({ length: pages }, (_, i) => (
                  <button
                    key={i}
                    className="btn btn-small"
                    aria-pressed={i === pageIndex}
                    onClick={() => {
                      setPage(i)
                      setSelected(undefined)
                    }}
                    title={`Page ${i + 1}`}
                  >
                    {i + 1}
                  </button>
                ))}
                {(
                  <>
                    <button className="btn btn-small btn-icon" title="One page fewer" disabled={pages <= 1 || pending > 0} onClick={() => act({ type: 'set-pages', format, pages: pages - 1 })}>
                      −
                    </button>
                    <span className="faint">{pages === 1 ? '1 page' : `${pages} pages`}</span>
                    <button className="btn btn-small btn-icon" title="One more page" disabled={pages >= maxPages || pending > 0} onClick={() => act({ type: 'set-pages', format, pages: pages + 1 })}>
                      +
                    </button>
                  </>
                )}
              </span>
            )}
            <span className="spacer" style={{ flex: 1 }} />
            <label className="toggle">
              <input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} />
              Snap to grid: {snap ? 'on' : 'off'}
            </label>
            <label className="toggle">
              <input type="checkbox" checked={grid} onChange={(e) => setGrid(e.target.checked)} />
              Show grid
            </label>
          </footer>
        </section>

        <Properties
          meta={props.meta}
          act={act}
          project={project}
          scene={scene}
          selected={selected}
          box={selected ? boxes[selected] : undefined}
          onMove={(rect) => selected && move(selected, rect, [])}
          onReset={() => selected && act({ type: 'reset-node', format, node: selected })}
        />
      </div>
      {toast && <div className={`toast${toast.error ? ' err' : ''}`}>{toast.text}</div>}
    </div>
  )
}
