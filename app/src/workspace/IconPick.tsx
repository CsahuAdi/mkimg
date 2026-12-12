import { useEffect, useRef, useState } from 'react'
import { ICON_NAMES, iconSvg, type IconChoice, type IconName } from '../engine'

/** One of the icon set, drawn the way the page draws it. The SVG is the engine's own, never the owner's. */
export function Icon(props: { name: IconName }) {
  return <span className="icon-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: iconSvg(props.name) }} />
}

/**
 * The small icon before a line, a figure's label or a section heading. `ruled` is what the rules
 * would choose; lines may go back to it, sections have none and only show one the owner picks.
 */
export function IconPick(props: { value: IconChoice | undefined; ruled?: IconName; lines: boolean; onPick: (icon: IconChoice | null) => void }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', esc)
    }
  }, [open])
  const shown = props.value === 'none' ? undefined : (props.value ?? (props.lines ? props.ruled : undefined))
  const pick = (icon: IconChoice | null) => {
    setOpen(false)
    if (icon !== (props.value ?? null)) props.onPick(icon)
  }
  return (
    <div className="icon-pick" ref={box}>
      <button className={`icon-button${shown ? ' set' : ''}`} title={shown ? `Icon: ${shown.replace(/-/g, ' ')}` : 'Add an icon'} onClick={() => setOpen(!open)}>
        {shown ? <Icon name={shown} /> : <span className="icon-add">+</span>}
      </button>
      {open && (
        <div className="icon-menu" role="dialog" aria-label="Choose an icon">
          <div className="icon-menu-modes">
            {props.lines && props.ruled && (
              <button className={props.value === undefined ? 'on' : ''} onClick={() => pick(null)}>
                Automatic
              </button>
            )}
            <button className={props.value === 'none' || (!props.lines && !props.value) ? 'on' : ''} onClick={() => pick(props.lines ? 'none' : null)}>
              No icon
            </button>
          </div>
          <div className="icon-grid">
            {ICON_NAMES.map((name) => (
              <button key={name} className={props.value === name ? 'on' : ''} title={name.replace(/-/g, ' ')} onClick={() => pick(name)}>
                <Icon name={name} />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
