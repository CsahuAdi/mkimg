import { useEffect, useState } from 'react'
import { api, type Meta } from '../api'
import { formatName } from '../describe'
import type { ContentKind } from '../engine'
import { Onboarding } from './Onboarding'

type Summary = Awaited<ReturnType<typeof api.projects>>['projects'][number]

/** Home: what you can make, each with a sample to open, then your own designs. */
export function Home(props: { meta: Meta; onNew: (kind?: ContentKind) => void; onOpen: (id: string) => void; onSample: (fixture: string) => Promise<void> }) {
  const [projects, setProjects] = useState<Summary[]>()
  const [busy, setBusy] = useState<string>()
  const [error, setError] = useState<string>()
  useEffect(() => {
    api.projects().then((r) => setProjects(r.projects), (e) => setError((e as Error).message))
  }, [])

  const sample = async (f: string) => {
    setBusy(f)
    setError(undefined)
    try {
      await props.onSample(f)
    } catch (err) {
      setError((err as Error).message)
      setBusy(undefined)
    }
  }

  return (
    <Onboarding onHome={() => undefined}>
      <div style={{ display: 'flex', alignItems: 'end', gap: 16, marginBottom: 8 }}>
        <div style={{ flex: 1 }}>
          <h1>What are you making?</h1>
          <p className="muted">Paste what you already have. Every word and number stays yours, and every format follows the one copy.</p>
        </div>
        <button className="btn btn-big" onClick={() => props.onNew()}>
          Not sure? Paste it and we'll tell
        </button>
      </div>
      {error && <div className="error">{error}</div>}
      <div className="kind-grid">
        {props.meta.kinds.map((k) => {
          const samples = props.meta.samples.filter((s) => s.kind === k.id)
          return (
            <div key={k.id} className="card kind-card">
              <button className="kind-main" onClick={() => props.onNew(k.id)}>
                <strong>{k.name}</strong>
                <span className="muted">{k.tagline}</span>
                <span className="faint kind-formats">{k.defaultFormats.map((f) => formatName(f, k.id)).join(' · ')}</span>
              </button>
              {samples.length > 0 && (
                <div className="kind-samples">
                  <span className="faint">Sample:</span>
                  {samples.map((s) => (
                    <button key={s.id} className="link" disabled={Boolean(busy)} onClick={() => sample(s.id)}>
                      {busy === s.id ? 'Designing…' : s.title}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
      {projects && projects.length > 0 && (
        <>
          <h2 style={{ marginTop: 40 }}>Your designs</h2>
          <div className="project-list">
            {projects.map((p) => (
              <button key={p.id} className="card project-card" onClick={() => props.onOpen(p.id)}>
                <strong>{p.name}</strong>
                <p className="faint" style={{ marginTop: 6, fontSize: 13 }}>
                  {props.meta.kinds.find((k) => k.id === p.kind)?.name} · {p.formats.map((f) => formatName(f, p.kind)).join(' · ')}
                </p>
                <p className="faint" style={{ marginTop: 4, fontSize: 12 }}>
                  Edited {new Date(p.updatedAt).toLocaleString()}
                </p>
              </button>
            ))}
          </div>
        </>
      )}
    </Onboarding>
  )
}
