import { Fragment, useState, type DragEvent, type ReactNode } from 'react'
import type { OpenIssue } from '../api'
import { blockName, rowNote } from '../describe'
import { KINDS, blockIcon, sectionIconFor, type Block, type ContentAction, type ContentKind, type IconChoice, type Project } from '../engine'
import { IconPick } from './IconPick'

/** Lines a poster prints as words, which can turn into one another keeping their text. */
const LINE_TYPES = ['headline', 'kicker', 'body', 'offer', 'when', 'place', 'cta', 'fine-print'] as const
type LineType = (typeof LINE_TYPES)[number]
const LINE_NAMES: Record<LineType, string> = {
  headline: 'Headline',
  kicker: 'Line above the headline',
  body: 'Text',
  offer: 'Offer',
  when: 'Date and time',
  place: 'Place',
  cta: 'Call to action',
  'fine-print': 'Fine print',
}
/** Figures, added from what the owner types: never from made-up rows. */
const FIGURE_TYPES = { stat: 'Key figure', chart: 'Bar chart', steps: 'Steps', table: 'Table' } as const
type FigureType = keyof typeof FIGURE_TYPES
type Figure = Extract<Block, { type: FigureType }>

const lineType = (block: Block): LineType | undefined => (block.type === 'text' ? block.role : (LINE_TYPES as readonly string[]).includes(block.type) ? (block.type as LineType) : undefined)

/** A line of words as another type, keeping its text (and a call to action's link while it stays one). */
/** The lines and figures that can carry an icon. */
const ICON_HOLDERS = new Set(['text', 'when', 'place', 'cta', 'stat'])

function asLine(type: LineType, text: string, from?: Block): Block {
  if (type === 'headline' || type === 'kicker' || type === 'body' || type === 'fine-print') return { type: 'text', role: type, text }
  if (type === 'cta') return { type: 'cta', text, ...(from?.type === 'cta' && from.url ? { url: from.url } : {}) }
  return { type, text }
}

/** What a drag carries: a line, an item or a section, by id. */
const DRAG = { block: 'application/x-ms-block', item: 'application/x-ms-item', section: 'application/x-ms-section' } as const
type DragKind = keyof typeof DRAG
const carries = (e: DragEvent, kind: DragKind) => e.dataTransfer.types.includes(DRAG[kind])

/** A handle that drags its whole row. */
function Grip(props: { kind: DragKind; id: string; title: string }) {
  return (
    <span
      className="grip"
      draggable
      title={props.title}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG[props.kind], props.id)
        e.dataTransfer.effectAllowed = 'move'
        const row = (e.currentTarget as HTMLElement).closest('[data-drag-row]')
        if (row) e.dataTransfer.setDragImage(row, 12, 12)
      }}
    >
      ⠿
    </span>
  )
}

/** Drop handlers for a row that takes the dragged thing's place. */
function dropOn(kind: DragKind, onDrop: (id: string) => void, setOver: (on: boolean) => void) {
  return {
    onDragOver: (e: DragEvent) => {
      if (!carries(e, kind)) return
      e.preventDefault()
      e.stopPropagation()
      setOver(true)
    },
    onDragLeave: () => setOver(false),
    onDrop: (e: DragEvent) => {
      if (!carries(e, kind)) return
      e.preventDefault()
      e.stopPropagation()
      setOver(false)
      onDrop(e.dataTransfer.getData(DRAG[kind]))
    },
  }
}

/**
 * The content as a list: the one place it changes, for every format at once. What it is and its
 * name come first, then a poster's lines, then any items and notes. Names, lines and prices are
 * borderless inputs that save when you leave them or press Enter; rows drag by their handle.
 * Adding or removing a part lays every format out again, keeping what the owner placed by hand.
 */
export function MenuPanel(props: { project: Project; issues: Record<string, OpenIssue[]>; onAction: (a: ContentAction) => void }) {
  const { project, onAction } = props
  const { menu } = project
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState<string>()
  const [addingLine, setAddingLine] = useState(false)
  const [addingSection, setAddingSection] = useState(false)
  const [over, setOver] = useState<string>()
  const q = query.trim().toLowerCase()
  const dishes = Object.keys(menu.items).length
  const kind = KINDS[menu.kind]
  const poster = kind.layout === 'poster'
  const hasList = menu.sectionOrder.length > 0
  const nouns = (n: number) => `${n} ${n === 1 ? kind.item.one : kind.item.many}`
  const hovering = (key: string) => (on: boolean) => setOver((o) => (on ? key : o === key ? undefined : o))

  const removeBlock = (id: string, block: Block) => confirm(`Remove "${blockName(block)}" from every format?`) && onAction({ type: 'remove-block', block: id })

  return (
    <aside className="panel">
      <div className="panel-head">
        <select
          className="kind-select"
          value={menu.kind}
          title="What this is. Changing it keeps your content and lays every format out again."
          onChange={(e) => onAction({ type: 'set-kind', kind: e.target.value as ContentKind })}
        >
          {Object.values(KINDS).map((k) => (
            <option key={k.id} value={k.id}>
              {k.name}
            </option>
          ))}
        </select>
        {hasList && (
          <button className="btn btn-small btn-dashed" onClick={() => setAdding(menu.sectionOrder[0])}>
            + Add {kind.item.one}
          </button>
        )}
      </div>
      {dishes > 8 && (
        <div style={{ padding: '0 16px 6px' }}>
          <input className="input" placeholder={`Search ${kind.item.many}`} value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      )}
      <div className="panel-body">
        {!q && (
          <div>
            <label className="block-row">
              <span className="faint">{menu.kind === 'menu' ? 'Restaurant name' : 'Business name'}</span>
              <Field
                value={menu.titleUnset ? '' : menu.title}
                placeholder={poster ? 'None: not printed' : kind.defaultTitle}
                onCommit={(title) => title && title !== menu.title && onAction({ type: 'set-title', title })}
              />
            </label>
            <label className="block-row">
              <span className="faint">Line under the name</span>
              <Field value={menu.subtitle ?? ''} placeholder="None" onCommit={(v) => v !== (menu.subtitle ?? '') && onAction({ type: 'set-subtitle', subtitle: v || null })} />
            </label>
          </div>
        )}

        {!q && poster && (
          <div>
            <div className="label section-name">Lines</div>
            {menu.blockOrder.map((bid, index) => {
              const block = menu.blocks[bid]!
              const head = (
                <div className="line-head">
                  <Grip kind="block" id={bid} title="Drag to move" />
                  {lineType(block) ? (
                    <select
                      className="line-type"
                      value={lineType(block)}
                      title="What this line is"
                      onChange={(e) => onAction({ type: 'set-block', block: bid, value: asLine(e.target.value as LineType, (block as { text: string }).text, block) })}
                    >
                      {LINE_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {LINE_NAMES[t]}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="faint">{blockName(block)}</span>
                  )}
                  {ICON_HOLDERS.has(block.type) && (
                    <IconPick
                      lines
                      value={(block as { icon?: IconChoice }).icon}
                      ruled={blockIcon({ ...(block as { type: string; text?: string }), icon: undefined })}
                      onPick={(icon) => onAction({ type: 'set-block-icon', block: bid, icon })}
                    />
                  )}
                  <button className="remove" title={`Remove ${blockName(block).toLowerCase()}`} onClick={() => removeBlock(bid, block)}>
                    ×
                  </button>
                </div>
              )
              const drop = dropOn('block', (id) => id !== bid && onAction({ type: 'move-block', block: id, to: index }), hovering(`b:${bid}`))
              if (block.type === 'stat' || block.type === 'chart' || block.type === 'steps' || block.type === 'table') {
                return (
                  <div key={bid} data-drag-row className={over === `b:${bid}` ? 'drop-target' : undefined} {...drop}>
                    <FigureFields id={bid} block={block} head={head} onAction={onAction} />
                  </div>
                )
              }
              return (
                <div key={bid} data-drag-row className={`block-row${over === `b:${bid}` ? ' drop-target' : ''}`} {...drop}>
                  {head}
                  <Field value={block.text} onCommit={(text) => text && text !== block.text && onAction({ type: 'set-block-text', block: bid, text })} />
                  {block.type === 'cta' && (
                    <Field
                      className="link-field"
                      placeholder="Link for the QR code (optional)"
                      value={block.url ?? ''}
                      onCommit={(v) => {
                        // A bare domain is a web address: "kala.example/sale" works as typed.
                        const url = v === '' ? null : /^[a-z]+:\/\//i.test(v) ? v : `https://${v}`
                        if (url === (block.url ?? null)) return
                        if (url !== null && !URL.canParse(url)) return
                        onAction({ type: 'set-block-url', block: bid, url })
                      }}
                    />
                  )}
                </div>
              )
            })}
            {addingLine ? (
              <AddLine
                onDone={(block) => {
                  setAddingLine(false)
                  if (block) onAction({ type: 'add-block', block })
                }}
              />
            ) : (
              <button className="link add-link" onClick={() => setAddingLine(true)}>
                + Add a line, figure, chart or table
              </button>
            )}
          </div>
        )}

        {menu.sectionOrder.map((sid, sIndex) => {
          const section = menu.sections[sid]!
          const ids = section.order.filter((id) => !q || menu.items[id]!.name.toLowerCase().includes(q))
          if (q && ids.length === 0) return null
          const toSection = {
            onDragOver: (e: DragEvent) => {
              if (!carries(e, 'item') && !carries(e, 'section')) return
              e.preventDefault()
              setOver(`s:${sid}`)
            },
            onDragLeave: () => hovering(`s:${sid}`)(false),
            onDrop: (e: DragEvent) => {
              e.preventDefault()
              setOver(undefined)
              const item = e.dataTransfer.getData(DRAG.item)
              const moved = e.dataTransfer.getData(DRAG.section)
              if (item) onAction({ type: 'move-item', item, section: sid })
              else if (moved && moved !== sid) onAction({ type: 'move-section', section: moved, to: sIndex })
            },
          }
          return (
            <div key={sid} data-drag-row className={over === `s:${sid}` ? 'drop-target' : undefined} {...toSection}>
              <div className="section-head">
                {!q && <Grip kind="section" id={sid} title="Drag to move this section" />}
                <Field
                  className="section-field"
                  value={section.untitled ? '' : section.name}
                  placeholder="No heading"
                  onCommit={(name) => name && name !== section.name && onAction({ type: 'rename-section', section: sid, name })}
                />
                {!section.untitled && (
                  <IconPick
                    lines={false}
                    value={section.icon}
                    ruled={sectionIconFor(section.name)}
                    onPick={(icon) => onAction({ type: 'set-section-icon', section: sid, icon })}
                  />
                )}
                {(poster || menu.sectionOrder.length > 1) && (
                  <button
                    className="remove"
                    title={`Remove ${section.untitled ? 'these' : section.name} and the ${kind.item.many} in it`}
                    onClick={() => confirm(`Remove ${section.untitled ? 'this group' : section.name} and its ${nouns(section.order.length)} from every format?`) && onAction({ type: 'remove-section', section: sid })}
                  >
                    ×
                  </button>
                )}
              </div>
              {ids.map((id) => (
                <Row
                  key={id}
                  project={project}
                  id={id}
                  draggable={!q}
                  over={over === `i:${id}`}
                  note={rowNote(project, props.issues, id)}
                  onAction={onAction}
                  drop={dropOn('item', (item) => item !== id && onAction({ type: 'move-item', item, section: sid, to: section.order.indexOf(id) }), hovering(`i:${id}`))}
                />
              ))}
              {adding === sid ? (
                <NewDish
                  onDone={(name, amount) => {
                    setAdding(undefined)
                    if (name) onAction({ type: 'add-dish', section: sid, name, ...(amount === undefined ? {} : { amount }) })
                  }}
                  noun={kind.item.one}
                />
              ) : (
                !q && (
                  <button className="link add-link" onClick={() => setAdding(sid)}>
                    + Add to {section.untitled ? 'this group' : section.name.toLowerCase()}
                  </button>
                )
              )}
            </div>
          )
        })}
        {!q &&
          (addingSection ? (
            <NewSection
              onDone={(name) => {
                setAddingSection(false)
                if (name) onAction({ type: 'add-section', name })
              }}
            />
          ) : (
            (!poster || menu.sectionOrder.length < 3) && (
              <button className="link add-link" onClick={() => setAddingSection(true)}>
                + {poster && !hasList ? `Add a short list of ${kind.item.many} with prices` : 'Add a section'}
              </button>
            )
          ))}

        {!q && (hasList || menu.notes.length > 0) && (
          <div>
            <div className="label section-name">Notes</div>
            {[...menu.notes, ''].map((note, i) => (
              <Field
                key={`${i}:${note}`}
                className="note-field"
                value={note}
                placeholder={i === menu.notes.length ? '+ Add a note, such as taxes or allergens' : undefined}
                onCommit={(text) => {
                  if (text === note) return
                  const notes = [...menu.notes]
                  if (i === menu.notes.length) notes.push(text)
                  else if (text) notes[i] = text
                  else notes.splice(i, 1)
                  onAction({ type: 'set-notes', notes: notes.filter(Boolean) })
                }}
              />
            ))}
          </div>
        )}
      </div>
      <div className="panel-foot">
        {hasList ? `${nouns(dishes)} · ` : ''}
        {project.formats.length === 1 ? 'changes update the design' : `changes update all ${project.formats.length} formats`}
      </div>
    </aside>
  )
}

/**
 * A new line or figure. Words go in as typed; a chart, steps or table is typed one row a line,
 * so nothing prints that the owner did not write.
 */
function AddLine(props: { onDone: (block?: Block) => void }) {
  const [type, setType] = useState<LineType | FigureType>('body')
  const [text, setText] = useState('')
  const [value, setValue] = useState('')
  const [error, setError] = useState<string>()
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
  const figure = type in FIGURE_TYPES

  const build = (): Block | string => {
    if (!figure) return text.trim() ? asLine(type as LineType, text.trim()) : 'Type the line first'
    if (type === 'stat') return value.trim() && text.trim() ? { type: 'stat', value: value.trim().slice(0, 16), text: text.trim() } : 'Type the figure and what it counts'
    if (type === 'chart') {
      const rows = lines.map((l) => {
        const m = l.match(/^(.*?)[\s:,-]+([^\s]*\d[\d,.]*[^\s]*)$/)
        const figure = m ? barFigure(m[2]!) : undefined
        return m && figure && m[1]!.trim() ? { label: m[1]!.trim(), ...figure } : undefined
      })
      if (rows.some((r) => !r)) return 'Each line needs a label and a number, such as "March 265"'
      if (rows.length < 2 || rows.length > 12) return 'A chart takes 2 to 12 bars'
      return { type: 'chart', ...(value.trim() ? { text: value.trim() } : {}), rows: rows as { label: string; value: number }[] }
    }
    if (type === 'steps') {
      if (lines.length < 2 || lines.length > 10) return 'Steps take 2 to 10 lines'
      return { type: 'steps', ...(value.trim() ? { text: value.trim() } : {}), items: lines.map((l) => l.replace(/^\d+[.)]\s*/, '')) }
    }
    const cells = lines.map((l) => l.split(l.includes('\t') ? '\t' : l.includes('|') ? '|' : ',').map((c) => c.trim()))
    const [head, ...rows] = cells
    if (!head || rows.length === 0) return 'Type the headings on the first line, then a line per row'
    if (head.length > 6 || rows.length > 20) return 'A table takes up to 6 columns and 20 rows'
    return { type: 'table', ...(value.trim() ? { text: value.trim() } : {}), head, rows: rows.map((r) => head.map((_, i) => r[i] ?? '')) }
  }
  const done = () => {
    const block = build()
    if (typeof block === 'string') setError(block)
    else props.onDone(block)
  }
  const hint: Record<string, string> = { chart: 'One bar a line: label and number\nJan 210\nFeb 265', steps: 'One step a line', table: 'Headings on the first line, then one row a line,\ncells split by commas or tabs' }

  return (
    <div className="add-line">
      <select className="input" value={type} onChange={(e) => (setType(e.target.value as LineType | FigureType), setError(undefined))}>
        <optgroup label="Words">
          {LINE_TYPES.map((t) => (
            <option key={t} value={t}>
              {LINE_NAMES[t]}
            </option>
          ))}
        </optgroup>
        <optgroup label="Figures">
          {Object.entries(FIGURE_TYPES).map(([t, name]) => (
            <option key={t} value={t}>
              {name}
            </option>
          ))}
        </optgroup>
      </select>
      {figure && <input className="input" placeholder={type === 'stat' ? 'The figure, such as 98%' : 'Title (optional)'} value={value} onChange={(e) => setValue(e.target.value)} />}
      {type === 'stat' || !figure ? (
        <input
          className="input"
          autoFocus
          placeholder={type === 'stat' ? 'What it counts' : 'The words'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && done()}
        />
      ) : (
        <textarea className="input" rows={4} placeholder={hint[type]} value={text} onChange={(e) => setText(e.target.value)} />
      )}
      {error && <div className="error-text">{error}</div>}
      <div className="row-buttons">
        <button className="btn btn-small btn-primary" onClick={done}>
          Add
        </button>
        <button className="btn btn-small" onClick={() => props.onDone()}>
          Cancel
        </button>
      </div>
    </div>
  )
}

function NewSection(props: { onDone: (name?: string) => void }) {
  const [name, setName] = useState('')
  return (
    <div className="row" style={{ gridTemplateColumns: '1fr 24px' }} onKeyDown={(e) => (e.key === 'Enter' ? props.onDone(name.trim() || undefined) : e.key === 'Escape' && props.onDone())}>
      <input className="inline" autoFocus placeholder="Section name" value={name} onChange={(e) => setName(e.target.value)} style={{ borderColor: 'var(--border)' }} />
      <button className="remove" style={{ visibility: 'visible' }} title="Add" onClick={() => props.onDone(name.trim() || undefined)}>
        ✓
      </button>
    </div>
  )
}

function Row(props: {
  project: Project
  id: string
  note?: string
  draggable: boolean
  over: boolean
  drop: ReturnType<typeof dropOn>
  onAction: (a: ContentAction) => void
}) {
  const item = props.project.menu.items[props.id]!
  const prices = item.prices.length ? item.prices : [undefined]
  return (
    <div data-drag-row className={`row${props.note ? ' warn' : ''}${item.available ? '' : ' unavailable'}${props.over ? ' drop-target' : ''}`} {...props.drop}>
      {props.draggable ? <Grip kind="item" id={props.id} title="Drag to move, to another section too" /> : <span />}
      <Field value={item.name} onCommit={(name) => name && name !== item.name && props.onAction({ type: 'set-name', item: props.id, name })} />
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {prices.map((p, i) => (
          <Field
            key={i}
            className="price"
            numeric
            placeholder={p ? undefined : 'Price'}
            title={p?.label}
            value={p ? String(p.amount) : ''}
            onCommit={(v) => {
              const amount = Number(v)
              if (v !== '' && Number.isFinite(amount) && amount >= 0 && amount !== p?.amount) props.onAction({ type: 'set-price', item: props.id, variant: i, amount })
            }}
          />
        ))}
      </div>
      <button className="remove" title={`Remove ${item.name}`} onClick={() => confirm(`Remove ${item.name} from every format?`) && props.onAction({ type: 'remove-dish', item: props.id })}>
        ×
      </button>
      {props.note && (
        <div className="row-note">
          <span className="dot" />
          {props.note}
        </div>
      )}
    </div>
  )
}

/** An input that keeps its own text while focused and reports it on blur or Enter. */
function Field(props: { value: string; onCommit: (v: string) => void; className?: string; numeric?: boolean; placeholder?: string; title?: string }): ReactNode {
  const [draft, setDraft] = useState<string>()
  return (
    <input
      className={`inline ${props.className ?? ''}`}
      value={draft ?? props.value}
      placeholder={props.placeholder}
      title={props.title}
      inputMode={props.numeric ? 'decimal' : undefined}
      onFocus={() => setDraft(props.value)}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
        if (e.key === 'Escape') {
          setDraft(props.value)
          requestAnimationFrame(() => (e.target as HTMLInputElement).blur())
        }
      }}
      onBlur={() => {
        if (draft !== undefined) props.onCommit(draft.trim())
        setDraft(undefined)
      }}
    />
  )
}

function NewDish(props: { onDone: (name?: string, amount?: number) => void; noun: string }) {
  const [name, setName] = useState('')
  const [price, setPrice] = useState('')
  const done = () => props.onDone(name.trim() || undefined, price.trim() === '' ? undefined : Number(price))
  return (
    <div className="row" onKeyDown={(e) => e.key === 'Enter' && done()}>
      <span />
      <input className="inline" autoFocus placeholder={`${props.noun[0]!.toUpperCase()}${props.noun.slice(1)} name`} value={name} onChange={(e) => setName(e.target.value)} style={{ borderColor: 'var(--border)' }} />
      <input className="inline price" placeholder="Price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} style={{ borderColor: 'var(--border)' }} />
      <button className="remove" style={{ visibility: 'visible' }} title="Add" onClick={done}>
        ✓
      </button>
    </div>
  )
}

/** The number a bar is drawn from, read from the figure as the owner writes it: "₹1.2L" → 1.2. */
function barFigure(text: string): { value: number; shown?: string } | undefined {
  const m = text.match(/\d[\d,]*(?:\.\d+)?/)
  if (!m) return undefined
  const value = Number(m[0].replace(/,/g, ''))
  return text === m[0] || text === String(value) ? { value } : { value, shown: text }
}

/**
 * A stat, chart, steps or table, field by field. Each edit sends the whole block back, so the
 * engine checks it as one piece; a chart's printed figure and its bar always come from one entry.
 */
function FigureFields(props: { id: string; block: Figure; head: ReactNode; onAction: (a: ContentAction) => void }) {
  const { id, block } = props
  const send = (value: Figure) => props.onAction({ type: 'set-block', block: id, value })
  const title = (placeholder: string) => (
    <Field
      placeholder={placeholder}
      value={block.text ?? ''}
      onCommit={(text) => {
        if (text === (block.text ?? '')) return
        if (block.type === 'stat') return text && send({ ...block, text })
        const { text: _old, ...rest } = block
        send(text ? { ...rest, text } : rest)
      }}
    />
  )
  const remove = (onClick: () => void, what: string) => (
    <button className="remove" title={`Remove ${what}`} onClick={onClick}>
      ×
    </button>
  )
  return (
    <div className="block-row figure">
      {props.head}
      {block.type === 'stat' && (
        <>
          <Field className="figure-value" value={block.value} onCommit={(value) => value && value !== block.value && send({ ...block, value })} />
          {title('What it counts')}
        </>
      )}
      {block.type === 'chart' && (
        <>
          {title('Title (optional)')}
          {block.rows.map((row, i) => (
            <div key={i} className="figure-line">
              <Field value={row.label} onCommit={(label) => label && label !== row.label && send({ ...block, rows: block.rows.map((r, k) => (k === i ? { ...r, label } : r)) })} />
              <Field
                className="price"
                numeric
                title="The figure as it should print; the bar is drawn from its number"
                value={row.shown ?? String(row.value)}
                onCommit={(text) => {
                  const figure = barFigure(text)
                  if (!figure || text === (row.shown ?? String(row.value))) return
                  send({ ...block, rows: block.rows.map((r, k) => (k === i ? { label: r.label, ...figure } : r)) })
                }}
              />
              {block.rows.length > 2 && remove(() => send({ ...block, rows: block.rows.filter((_, k) => k !== i) }), row.label)}
            </div>
          ))}
          {block.rows.length < 12 && (
            <button className="btn btn-small btn-dashed" onClick={() => send({ ...block, rows: [...block.rows, { label: `Bar ${block.rows.length + 1}`, value: 0 }] })}>
              + Add bar
            </button>
          )}
        </>
      )}
      {block.type === 'steps' && (
        <>
          {title('Title (optional)')}
          {block.items.map((item, i) => (
            <div key={i} className="figure-line">
              <span className="faint step-no">{i + 1}</span>
              <Field value={item} onCommit={(text) => text && text !== item && send({ ...block, items: block.items.map((t, k) => (k === i ? text : t)) })} />
              {block.items.length > 2 && remove(() => send({ ...block, items: block.items.filter((_, k) => k !== i) }), `step ${i + 1}`)}
            </div>
          ))}
          {block.items.length < 10 && (
            <button className="btn btn-small btn-dashed" onClick={() => send({ ...block, items: [...block.items, `Step ${block.items.length + 1}`] })}>
              + Add step
            </button>
          )}
        </>
      )}
      {block.type === 'table' && (
        <>
          {title('Title (optional)')}
          <div className="figure-table" style={{ gridTemplateColumns: `repeat(${block.head.length}, minmax(0, 1fr)) 20px` }}>
            {block.head.map((h, c) => (
              <Field key={`h${c}`} className="figure-head" value={h} onCommit={(text) => text && text !== h && send({ ...block, head: block.head.map((x, k) => (k === c ? text : x)) })} />
            ))}
            <span />
            {block.rows.map((row, r) => (
              <Fragment key={r}>
                {row.map((cell, c) => (
                  <Field key={c} value={cell} onCommit={(text) => text !== cell && send({ ...block, rows: block.rows.map((x, k) => (k === r ? x.map((y, j) => (j === c ? text : y)) : x)) })} />
                ))}
                {block.rows.length > 1 ? remove(() => send({ ...block, rows: block.rows.filter((_, k) => k !== r) }), `row ${r + 1}`) : <span />}
              </Fragment>
            ))}
          </div>
          {block.rows.length < 20 && (
            <button className="btn btn-small btn-dashed" onClick={() => send({ ...block, rows: [...block.rows, block.head.map(() => '')] })}>
              + Add row
            </button>
          )}
        </>
      )}
    </div>
  )
}
