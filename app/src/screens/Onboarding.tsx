import type { ReactNode } from 'react'

export function Logo(props: { onClick?: () => void }) {
  return (
    <div className="logo" onClick={props.onClick}>
      <span className="logo-mark">m</span>
      mkimg
    </div>
  )
}

/** The setup frame: logo and the three-step bar. */
export function Onboarding(props: { step?: 1 | 2 | 3; onHome: () => void; children: ReactNode }) {
  const steps = ['Your content', 'Pick a look', 'Pictures', 'Edit and publish']
  return (
    <div className="onboard">
      <header className="onboard-head">
        <Logo onClick={props.onHome} />
        {props.step && (
          <nav className="steps">
            {steps.map((s, i) => (
              <span key={s} aria-current={props.step === i + 1 ? 'step' : undefined}>
                <b>{i + 1}</b>
                {s}
              </span>
            ))}
          </nav>
        )}
      </header>
      <main className="onboard-body">{props.children}</main>
    </div>
  )
}
