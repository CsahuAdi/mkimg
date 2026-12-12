import { useState } from 'react'

export interface AskOutcome {
  changes: string[]
  /** Why part of it was not done, or what is needed. */
  reply: string
  /** Things to know: words written by AI, a layout that was let go. */
  notes: string[]
  /** Web pages the change took its figures from. */
  found?: { title: string; url: string }[]
}

/**
 * A change asked for in words. What changed is listed under the box with an Undo, so the owner
 * sees exactly what the request did before going on.
 */
export function AskBar(props: {
  onAsk: (request: string) => Promise<AskOutcome>
  onUndo?: () => void
  /** Why asking is not available, if it is not. */
  unavailable?: string
  placeholder: string
  busy?: boolean
  /** What the request is about: the selection, in words. */
  scope?: string
  onClearScope?: () => void
  /** Changes worth one click, sent as if typed. */
  suggestions?: string[]
}) {
  const [request, setRequest] = useState('')
  const [asking, setAsking] = useState(false)
  const [outcome, setOutcome] = useState<AskOutcome & { request: string }>()
  const [error, setError] = useState<string>()

  const send = async (typed?: string) => {
    const text = (typed ?? request).trim()
    if (!text || asking) return
    setAsking(true)
    setError(undefined)
    setOutcome(undefined)
    try {
      setOutcome({ ...(await props.onAsk(text)), request: text })
      if (typed === undefined) setRequest('')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setAsking(false)
    }
  }

  return (
    <div className="ask">
      {(props.scope || (props.suggestions?.length ?? 0) > 0) && !props.unavailable && (
        <div className="ask-scope">
          {props.scope && (
            <span className="ask-about">
              About {props.scope}
              {props.onClearScope && (
                <button type="button" title="Ask about the whole design" onClick={props.onClearScope}>
                  ×
                </button>
              )}
            </span>
          )}
          {props.suggestions?.map((s) => (
            <button key={s} type="button" className="suggest" disabled={asking || props.busy} onClick={() => send(s)}>
              {s}
            </button>
          ))}
        </div>
      )}
      <form
        className="ask-row"
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
      >
        <input
          className="input"
          value={request}
          onChange={(e) => setRequest(e.target.value)}
          placeholder={props.unavailable ?? props.placeholder}
          disabled={Boolean(props.unavailable) || asking}
          maxLength={2000}
          aria-label="Ask for a change"
        />
        <button className="btn btn-primary" type="submit" disabled={Boolean(props.unavailable) || asking || props.busy || !request.trim()}>
          {asking ? 'Changing…' : 'Change it'}
        </button>
      </form>
      {error && <div className="ask-result err">{error}</div>}
      {outcome && (
        <div className="ask-result">
          <div className="ask-head">
            <span className="faint">“{outcome.request}”</span>
            <button className="btn btn-small btn-icon" title="Close" onClick={() => setOutcome(undefined)}>
              ×
            </button>
          </div>
          {outcome.changes.length > 0 && (
            <ul>
              {outcome.changes.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          )}
          {outcome.reply && <p>{outcome.reply}</p>}
          {outcome.found && outcome.found.length > 0 && (
            <p className="faint">
              From the web:{' '}
              {outcome.found.map((s, i) => (
                <span key={s.url}>
                  {i > 0 && ' · '}
                  <a href={s.url} target="_blank" rel="noreferrer">
                    {s.title}
                  </a>
                </span>
              ))}
            </p>
          )}
          {outcome.notes.map((n, i) => (
            <p key={i} className="ask-note">
              {n}
            </p>
          ))}
          {outcome.changes.length > 0 && props.onUndo && (
            <button
              className="btn btn-small"
              disabled={props.busy}
              onClick={() => {
                props.onUndo!()
                setOutcome(undefined)
              }}
            >
              Undo this change
            </button>
          )}
        </div>
      )}
    </div>
  )
}
