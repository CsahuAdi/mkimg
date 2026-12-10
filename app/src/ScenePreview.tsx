import { forwardRef, useMemo } from 'react'
import { assetUrl, fontImport } from './api'
import { getStyle, renderScene, storeId, type MenuDocument, type Scene } from './engine'

export const MM_TO_PX = 96 / 25.4

/** The page's size in CSS pixels, as the renderer lays it out. */
export function pagePx(scene: Scene): { w: number; h: number; unitPx: number } {
  const unitPx = scene.canvas.unit === 'mm' ? MM_TO_PX : 1
  return { w: scene.canvas.w * unitPx, h: scene.canvas.h * unitPx, unitPx }
}

/** The scene as HTML, showing one page of a page sequence (the first by default). */
export function sceneHtml(menu: MenuDocument, scene: Scene, page = 0): string {
  const style = getStyle(scene.style.id)
  const html = renderScene({ menu, scene, style }, {
    fontCss: fontImport(style.id, JSON.stringify(menu.items)),
    // Library images load from the engine, by full address: the iframe is a srcdoc page.
    resolveAsset: (asset) => {
      const id = storeId(asset.src)
      return id ? new URL(assetUrl(id), location.href).href : undefined
    },
  })
  if (scene.pages <= 1) return html
  return html.replace('</head>', `<style>.ms-page:not([data-page="${page}"]){display:none}</style></head>`)
}

/**
 * A scene rendered by the engine's own renderer in an iframe, so the design's CSS cannot touch the
 * app's and the app's cannot touch the design. `scale` shrinks it to fit.
 */
export const ScenePreview = forwardRef<HTMLIFrameElement, { menu: MenuDocument; scene: Scene; scale: number; page?: number; onLoad?: () => void }>(function ScenePreview(
  { menu, scene, scale, page = 0, onLoad },
  ref,
) {
  const html = useMemo(() => sceneHtml(menu, scene, page), [menu, scene, page])
  const { w, h } = pagePx(scene)
  return (
    <div style={{ width: w * scale, height: h * scale, overflow: 'hidden', flex: 'none' }}>
      <iframe ref={ref} title="Design" srcDoc={html} onLoad={onLoad} style={{ width: w, height: h, transform: `scale(${scale})`, transformOrigin: '0 0', border: 0, display: 'block', pointerEvents: 'none' }} />
    </div>
  )
})
