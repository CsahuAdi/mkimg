import { useEffect, useState } from 'react'
import { api, type Meta, type ProjectView } from './api'
import type { Brief, ContentKind } from './engine'
import { Home } from './screens/Home'
import { PickLook } from './screens/PickLook'
import { Pictures } from './screens/Pictures'
import { Start } from './screens/Start'
import { Workspace } from './workspace/Workspace'

type Route = { screen: 'home' } | { screen: 'start'; kind?: ContentKind } | { screen: 'look'; brief: Brief } | { screen: 'pictures'; brief: Brief; style: string; ai: boolean } | { screen: 'project'; id: string; view?: ProjectView }

const fromHash = (): Route => {
  const id = location.hash.match(/^#\/p\/([\w-]+)/)?.[1]
  if (id) return { screen: 'project', id }
  const kind = location.hash.match(/^#\/new(?:\/([\w-]+))?$/)
  return kind ? { screen: 'start', ...(kind[1] ? { kind: kind[1] as ContentKind } : {}) } : { screen: 'home' }
}

export function App() {
  const [meta, setMeta] = useState<Meta>()
  const [error, setError] = useState<string>()
  const [route, setRoute] = useState<Route>(fromHash)

  useEffect(() => {
    api.meta().then(setMeta, (e) => setError(`The engine is not running (${(e as Error).message}). Start it with npm run serve in engine/.`))
    const onHash = () => setRoute(fromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  // Opening a project by link loads it first.
  useEffect(() => {
    if (route.screen === 'project' && !route.view) {
      api.project(route.id).then(
        (view) => setRoute({ screen: 'project', id: route.id, view }),
        (e) => setError((e as Error).message),
      )
    }
  }, [route])

  const go = (r: Route, hash: string) => {
    history.pushState(null, '', hash)
    setRoute(r)
  }
  const open = (view: ProjectView) => go({ screen: 'project', id: view.project.id, view }, `#/p/${view.project.id}`)

  if (error) return <div className="error" style={{ margin: 40 }}>{error}</div>
  if (!meta) return null
  switch (route.screen) {
    case 'home':
      return (
        <Home
          meta={meta}
          onNew={(kind) => go({ screen: 'start', ...(kind ? { kind } : {}) }, kind ? `#/new/${kind}` : '#/new')}
          onOpen={(id) => go({ screen: 'project', id }, `#/p/${id}`)}
          onSample={async (f) => open(await api.sample(f, 'editorial-warm'))}
        />
      )
    case 'start':
      return <Start key={route.kind ?? ''} meta={meta} kind={route.kind} onHome={() => go({ screen: 'home' }, '#/')} onNext={(brief) => setRoute({ screen: 'look', brief })} />
    case 'look':
      return <PickLook meta={meta} brief={route.brief} onHome={() => go({ screen: 'home' }, '#/')} onBack={() => setRoute({ screen: 'start' })} onNext={(c) => setRoute({ screen: 'pictures', brief: route.brief, ...c })} />
    case 'pictures':
      return <Pictures meta={meta} brief={route.brief} style={route.style} ai={route.ai} onHome={() => go({ screen: 'home' }, '#/')} onBack={() => setRoute({ screen: 'look', brief: route.brief })} onCreated={open} />
    case 'project':
      return route.view ? <Workspace key={route.id} meta={meta} initial={route.view} onHome={() => go({ screen: 'home' }, '#/')} /> : null
  }
}
