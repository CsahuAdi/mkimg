import { useState } from 'react'
import { api, type Meta } from '../api'
import { blockStrings, KINDS, type Brief } from '../engine'
import { blockName, formatName } from '../describe'
import { Onboarding } from './Onboarding'

const DEFAULT_FORMATS = ['a4-menu', 'table-tent', 'instagram-post']

/** Screen 1: the owner gives what they already have, then checks what was read before any design. */
export function Start(props: { meta: Meta; onNext: (brief: Brief) => void; onHome: () => void }) {
  const [mode, setMode] = useState<'text' | 'sheet'>('text')
  const [text, setText] = useState('')
  const [formats, setFormats] = useState<string[]>(DEFAULT_FORMATS)
  const [brief, setBrief] = useState<Brief>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const read = async () => {
    setBusy(true)
    setError(undefined)
    try {
      const { brief } = await api.brief(text)
      setBrief(brief)
      // What the owner asked for in their message wins over the default selection.
      if (brief.formats.length) setFormats(brief.formats)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const loadSheet = async (file: File) => setText(await file.text())

  const setPrice = (itemId: string, amount: number) => {
    if (!brief) return
    const item = brief.menu.items[itemId]!
    setBrief({ ...brief, menu: { ...brief.menu, items: { ...brief.menu.items, [itemId]: { ...item, prices: [{ amount }] } } } })
  }

  const dishes = brief ? Object.keys(brief.menu.items).length : 0
  const kind = brief ? KINDS[brief.menu.kind] : undefined
  const lines = brief?.menu.blockOrder.length ?? 0
  const unpriced = brief ? Object.entries(brief.menu.items).filter(([, i]) => i.prices.length === 0) : []

  return (
    <Onboarding step={1} onHome={props.onHome}>
      <h1>Start with what you have</h1>
      <p className="muted">
        A menu, a price list, a sale, an event, some news. Paste it the way you have it: a WhatsApp message, a list, a spreadsheet. We use only what you give us.
      </p>

      <div className="options">
        <button className="option" aria-pressed={mode === 'text'} onClick={() => setMode('text')}>
          <strong>Paste text</strong>
          <span className="faint">A list with prices, or what the poster should say</span>
        </button>
        <button className="option" disabled title="Reading photos comes later in this phase">
          <strong>Upload a photo of your menu</strong>
          <span className="faint">Coming soon</span>
        </button>
        <button className="option" aria-pressed={mode === 'sheet'} onClick={() => setMode('sheet')}>
          <strong>Import a spreadsheet</strong>
          <span className="faint">A CSV file with name and price columns</span>
        </button>
      </div>

      {mode === 'sheet' && (
        <p style={{ marginBottom: 12 }}>
          <input type="file" accept=".csv,.tsv,.txt" onChange={(e) => e.target.files?.[0] && loadSheet(e.target.files[0])} />
        </p>
      )}
      <textarea className="input" rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Spice Route Kitchen\n\nSTARTERS\nSamosa chaat 180\nPaneer tikka 260\n…\n\nor: Diwali sale at Kala Kurti House, flat 30% off, 1 to 5 November'} />

      <div style={{ margin: '24px 0 10px' }} className="label">
        What are you making?
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {props.meta.formats.map((f) => (
          <button key={f.id} className="chip" aria-pressed={formats.includes(f.id)} onClick={() => setFormats(formats.includes(f.id) ? formats.filter((x) => x !== f.id) : [...formats, f.id])}>
            {brief ? formatName(f.id, brief.menu.kind) : f.name.replace(/ \(.*\)/, '')}
          </button>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 12, marginTop: 24, alignItems: 'center' }}>
        <button className="btn btn-primary btn-big" disabled={!text.trim() || busy || !props.meta.ai} onClick={read}>
          {busy ? 'Reading…' : brief ? 'Read it again' : 'Read it'}
        </button>
        {!props.meta.ai && <span className="faint">Reading needs a Gemini key in engine/.env. You can still try a sample from the home screen.</span>}
      </div>
      {error && <div className="error" style={{ marginTop: 16 }}>{error}</div>}

      {brief && (
        <div className="card" style={{ marginTop: 28 }}>
          <h2>Here's what we found</h2>
          <p className="muted" style={{ marginBottom: 12 }}>
            {kind!.name}, {brief.menu.title}
            {dishes > 0 &&
              `: ${brief.menu.sectionOrder.length} ${brief.menu.sectionOrder.length === 1 ? 'section' : 'sections'} and ${dishes} ${dishes === 1 ? kind!.item.one : kind!.item.many}${unpriced.length ? `, ${dishes - unpriced.length} with prices` : ' with prices'}`}
            .
          </p>
          {brief.menu.blockOrder.map((bid) => (
            <div key={bid} className="found-row">
              <span className="faint" style={{ width: 150 }}>{blockName(brief.menu.blocks[bid]!)}</span>
              <span style={{ flex: 1 }}>{blockStrings(brief.menu.blocks[bid]!).join(' · ')}</span>
            </div>
          ))}
          {unpriced.map(([id, item]) => (
            <div key={id} className="found-row warn">
              <span className="dot" />
              <span style={{ flex: 1 }}>
                {item.name}: <b>No price found</b>
              </span>
              <input className="input" style={{ width: 120 }} placeholder="Add price" inputMode="decimal" onBlur={(e) => Number(e.target.value) > 0 && setPrice(id, Number(e.target.value))} />
            </div>
          ))}
          {brief.questions.map((q, i) => (
            <div key={i} className="found-row warn">
              <span className="dot" />
              {q.question}
            </div>
          ))}
          {brief.assumptions.length > 0 && (
            <ul className="muted" style={{ margin: '12px 0 0', paddingLeft: 18, lineHeight: 1.6 }}>
              {brief.assumptions.map((a, i) => (
                <li key={i}>{a}</li>
              ))}
            </ul>
          )}
          <div style={{ marginTop: 18 }}>
            <button className="btn btn-primary btn-big" disabled={(dishes === 0 && lines === 0) || formats.length === 0} onClick={() => props.onNext({ ...brief, formats: formats as Brief['formats'] })}>
              Choose a look
            </button>
          </div>
        </div>
      )}
    </Onboarding>
  )
}
