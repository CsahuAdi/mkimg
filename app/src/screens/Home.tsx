import { useEffect, useState } from 'react'
import { api, type Meta } from '../api'
import { formatName } from '../describe'
import { Onboarding } from './Onboarding'

type Summary = Awaited<ReturnType<typeof api.projects>>['projects'][number]

export function Home(props: { meta: Meta; onNew: () => void; onOpen: (id: string) => void; onSample: (fixture: string) => Promise<void> }) {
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
          <h1>Your designs</h1>
          <p className="muted">Menus, price lists and posters. Enter your content once; every format follows it.</p>
        </div>
        <button className="btn btn-primary btn-big" onClick={props.onNew}>
          Start something new
        </button>
      </div>
      {error && <div className="error">{error}</div>}
      {projects?.length === 0 && <p className="faint" style={{ marginTop: 24 }}>Nothing here yet.</p>}
      <div className="project-list">
        {projects?.map((p) => (
          <button key={p.id} className="card project-card" onClick={() => props.onOpen(p.id)}>
            <strong>{p.name}</strong>
            <p className="faint" style={{ marginTop: 6, fontSize: 13 }}>
              {p.formats.map((f) => formatName(f, p.kind)).join(' · ')}
            </p>
            <p className="faint" style={{ marginTop: 4, fontSize: 12 }}>
              Edited {new Date(p.updatedAt).toLocaleString()}
            </p>
          </button>
        ))}
      </div>
      {props.meta.samples.length > 0 && (
        <div style={{ marginTop: 40 }}>
          <div className="label" style={{ marginBottom: 10 }}>
            Or try a sample, no AI needed
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {props.meta.samples.map((f) => (
              <button key={f} className="chip" disabled={Boolean(busy)} onClick={() => sample(f)}>
                {busy === f ? 'Designing…' : f.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase())}
              </button>
            ))}
          </div>
        </div>
      )}
    </Onboarding>
  )
}
