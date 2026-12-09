import { useState } from 'react'
import type { OpenIssue } from '../api'
import { blockName, rowNote } from '../describe'
import { KINDS, type ContentAction, type Project } from '../engine'

/**
 * The content as a list: the one place it changes, for every format at once. A poster's lines
 * come first, then any items. Names, lines and prices are borderless inputs that save when you
 * leave them or press Enter.
 */
export function MenuPanel(props: { project: Project; issues: Record<string, OpenIssue[]>; onAction: (a: ContentAction) => void }) {
  const { project } = props
  const { menu } = project
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState<string>()
  const q = query.trim().toLowerCase()
  const dishes = Object.keys(menu.items).length
  const kind = KINDS[menu.kind]
  const hasList = menu.sectionOrder.length > 0
  const nouns = (n: number) => `${n} ${n === 1 ? kind.item.one : kind.item.many}`

  return (
    <aside className="panel">
      <div className="panel-head">
        <h2>{kind.name}</h2>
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
        {!q && menu.blockOrder.length > 0 && (
          <div>
            <div className="label section-name">Lines</div>
            {menu.blockOrder.map((bid) => {
              const block = menu.blocks[bid]!
              return (
                <label key={bid} className="block-row">
                  <span className="faint">{blockName(block)}</span>
                  <Field value={block.text} onCommit={(text) => text && text !== block.text && props.onAction({ type: 'set-block-text', block: bid, text })} />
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
                        props.onAction({ type: 'set-block-url', block: bid, url })
                      }}
                    />
                  )}
                </label>
              )
            })}
          </div>
        )}
        {menu.sectionOrder.map((sid) => {
          const section = menu.sections[sid]!
          const ids = section.order.filter((id) => !q || menu.items[id]!.name.toLowerCase().includes(q))
          if (q && ids.length === 0) return null
          return (
            <div key={sid}>
              <div className="label section-name">{section.untitled ? 'No heading' : section.name}</div>
              {ids.map((id) => (
                <Row key={id} project={project} id={id} note={rowNote(project, props.issues, id)} onAction={props.onAction} />
              ))}
              {adding === sid ? (
                <NewDish
                  onDone={(name, amount) => {
                    setAdding(undefined)
                    if (name) props.onAction({ type: 'add-dish', section: sid, name, ...(amount === undefined ? {} : { amount }) })
                  }}
                  noun={kind.item.one}
                />
              ) : (
                !q && (
                  <button className="link" style={{ margin: '4px 7px', fontSize: 13 }} onClick={() => setAdding(sid)}>
                    + Add to {section.untitled ? 'this group' : section.name.toLowerCase()}
                  </button>
                )
              )}
            </div>
          )
        })}
      </div>
      <div className="panel-foot">
        {hasList ? `${nouns(dishes)} · ` : ''}
        {project.formats.length === 1 ? 'changes update the design' : `changes update all ${project.formats.length} formats`}
      </div>
    </aside>
  )
}

function Row(props: { project: Project; id: string; note?: string; onAction: (a: ContentAction) => void }) {
  const item = props.project.menu.items[props.id]!
  const prices = item.prices.length ? item.prices : [undefined]
  return (
    <div className={`row${props.note ? ' warn' : ''}${item.available ? '' : ' unavailable'}`}>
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
function Field(props: { value: string; onCommit: (v: string) => void; className?: string; numeric?: boolean; placeholder?: string; title?: string }) {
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
      <input className="inline" autoFocus placeholder={`${props.noun[0]!.toUpperCase()}${props.noun.slice(1)} name`} value={name} onChange={(e) => setName(e.target.value)} style={{ borderColor: 'var(--border)' }} />
      <input className="inline price" placeholder="Price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} style={{ borderColor: 'var(--border)' }} />
      <button className="remove" style={{ visibility: 'visible' }} title="Add" onClick={done}>
        ✓
      </button>
    </div>
  )
}
