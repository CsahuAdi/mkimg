import { forwardRef, useMemo } from 'react'
import { fontImport } from './api'
import { getStyle, renderScene, type MenuDocument, type Scene } from './engine'

export const MM_TO_PX = 96 / 25.4

/** The page's size in CSS pixels, as the renderer lays it out. */
export function pagePx(scene: Scene): { w: number; h: number; unitPx: number } {
  const unitPx = scene.canvas.unit === 'mm' ? MM_TO_PX : 1
  return { w: scene.canvas.w * unitPx, h: scene.canvas.h * unitPx, unitPx }
}

export function sceneHtml(menu: MenuDocument, scene: Scene): string {
  const style = getStyle(scene.style.id)
  return renderScene({ menu, scene, style }, { fontCss: fontImport(style.id, JSON.stringify(menu.items)) })
}

/**
 * A scene rendered by the engine's own renderer in an iframe, so the design's CSS cannot touch the
 * app's and the app's cannot touch the design. `scale` shrinks it to fit.
 */
export const ScenePreview = forwardRef<HTMLIFrameElement, { menu: MenuDocument; scene: Scene; scale: number; onLoad?: () => void }>(function ScenePreview(
  { menu, scene, scale, onLoad },
  ref,
) {
  const html = useMemo(() => sceneHtml(menu, scene), [menu, scene])
  const { w, h } = pagePx(scene)
  return (
    <div style={{ width: w * scale, height: h * scale, overflow: 'hidden', flex: 'none' }}>
      <iframe ref={ref} title="Design" srcDoc={html} onLoad={onLoad} style={{ width: w, height: h, transform: `scale(${scale})`, transformOrigin: '0 0', border: 0, display: 'block', pointerEvents: 'none' }} />
    </div>
  )
})
