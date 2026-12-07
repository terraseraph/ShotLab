import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { Recipe } from '@shotlab/grade'
import { closeDetail, fitSize, layerBox, renderDetail, visibleRect, wantsDetail, type DetailResult, type Zoom } from '../../lab/detail'

/** What a shown region was made for: it stays on screen only while every one of these still matches. */
interface Shown extends DetailResult {
  recipe: Recipe
  zoom: Zoom
  work: unknown
  box: { w: number; h: number }
  fit: { w: number; h: number }
}

const same = (a: Zoom, b: Zoom): boolean => a.s === b.s && a.x === b.x && a.y === b.y

/**
 * Full-detail zoom for the editor: once the photo is zoomed past the working image's own resolution and the zoom has
 * rested ~150 ms (or the recipe ~300 ms), the visible part is developed from the full-size file and laid over the
 * preview. Any zoom, pan, photo or recipe change hides it at once (the layer renders only while its inputs still match).
 * Attach `boxRef` to the zoomed container (`.edit-zoom`) and render `layer` inside it, above the preview and below overlays.
 */
export function useDetail(o: { shotId: number | null; enabled: boolean; recipe: Recipe; zoom: Zoom; work: unknown; preview: RefObject<HTMLCanvasElement | null> }): { boxRef: RefObject<HTMLDivElement | null>; layer: ReactNode } {
  const boxRef = useRef<HTMLDivElement>(null)
  const [res, setRes] = useState<Shown | null>(null)
  const lastZoom = useRef(o.zoom)
  const { shotId, enabled, recipe, zoom, work, preview } = o

  useEffect(() => {
    const zoomMoved = !same(lastZoom.current, zoom)
    lastZoom.current = zoom
    setRes(null)
    const box = boxRef.current, cv = preview.current
    if (!enabled || !work || shotId === null || !box || !cv || !cv.width) return closeDetail()
    const b = { w: box.offsetWidth, h: box.offsetHeight }
    const fit = fitSize(b, cv.width / cv.height)
    if (!wantsDetail({ fitW: fit.w, s: zoom.s, dpr: window.devicePixelRatio || 1, workW: cv.width, fullW: Infinity })) return closeDetail()
    const ctl = new AbortController()
    const timer = setTimeout(() => {
      renderDetail(shotId, recipe, visibleRect(b, fit, zoom), b, ctl.signal)
        .then((r) => !ctl.signal.aborted && r && setRes({ ...r, recipe, zoom, work, box: b, fit }))
        .catch(() => undefined) // aborted, or this photo can't give a region: the draft stays
    }, zoomMoved ? 150 : 300)
    return () => {
      clearTimeout(timer)
      ctl.abort()
    }
    // the zoom is compared by value: a mouse-up that re-sets the same numbers must not restart anything
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shotId, enabled, recipe, zoom.s, zoom.x, zoom.y, work, preview])

  useEffect(() => closeDetail, [])

  const live = res && res.recipe === recipe && res.work === work && same(res.zoom, zoom)
  const [l, t, w, h] = live ? layerBox(res.box, res.fit, res.rect) : [0, 0, 0, 0]
  return {
    boxRef,
    layer: live ? (
      <div className="edit-detail" data-detail="ready" aria-hidden style={{ left: l, top: t, width: w, height: h }} ref={(el) => el?.replaceChildren(res.canvas)} />
    ) : null
  }
}
