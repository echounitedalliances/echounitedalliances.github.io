import { useEffect, useRef } from 'react'
import { fitFrame, type LogoFrame, type LogoSource } from '../lib/logos'
import { logoPadding } from './ui'
import { useT } from '../lib/i18n'

/**
 * Framing an airline logo before it is sent for review, the way profile
 * pictures are framed: drag to move it, and pinch, scroll or use the slider to
 * zoom, until the square looks right. The small tiles beside it are the sizes
 * the site draws, updated as it moves. What the square shows is what is
 * uploaded (renderLogo in lib/logos.ts).
 *
 * The frame is kept in units of the square's side, so the editor, the
 * previews and the 512 px file all read the same numbers.
 */
export default function LogoCropper({
  source,
  frame,
  onChange,
}: {
  source: LogoSource
  frame: LogoFrame
  onChange: (f: LogoFrame) => void
}) {
  const t = useT()
  const box = useRef<HTMLDivElement>(null)
  const fit = fitFrame(source)
  // From a quarter of the fitted size (a long wordmark with room to spare) to
  // twelve times it (an icon picked out of a large banner).
  const minScale = fit.scale * 0.25
  const maxScale = fit.scale * 12
  const frameRef = useRef(frame)
  frameRef.current = frame

  /** Zoom to a new scale, keeping the point at (px, py) of the square where it is. */
  const zoomTo = (scale: number, px = 0.5, py = 0.5) => {
    const f = frameRef.current
    const s = Math.min(maxScale, Math.max(minScale, scale))
    const r = s / f.scale
    onChange({ scale: s, x: px - (px - f.x) * r, y: py - (py - f.y) * r })
  }

  // Pointers: one drags, two pinch. Wheel zooms about the cursor.
  useEffect(() => {
    const el = box.current
    if (!el) return
    const pts = new Map<number, { x: number; y: number }>()
    let last: { cx: number; cy: number; d: number } | null = null
    const rect = () => el.getBoundingClientRect()
    const summary = () => {
      const p = [...pts.values()]
      const cx = p.reduce((a, q) => a + q.x, 0) / p.length
      const cy = p.reduce((a, q) => a + q.y, 0) / p.length
      const d = p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0
      return { cx, cy, d }
    }
    const down = (e: PointerEvent) => {
      try {
        el.setPointerCapture(e.pointerId)
      } catch {
        /* a pointer the browser no longer tracks: drag without capture */
      }
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
      last = summary()
    }
    const move = (e: PointerEvent) => {
      if (!pts.has(e.pointerId) || !last) return
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
      const now = summary()
      const r = rect()
      const f = frameRef.current
      let next = { ...f, x: f.x + (now.cx - last.cx) / r.width, y: f.y + (now.cy - last.cy) / r.height }
      if (pts.size > 1 && last.d > 0 && now.d > 0) {
        const s = Math.min(maxScale, Math.max(minScale, f.scale * (now.d / last.d)))
        const k = s / f.scale
        const px = (now.cx - r.left) / r.width
        const py = (now.cy - r.top) / r.height
        next = { scale: s, x: px - (px - next.x) * k, y: py - (py - next.y) * k }
      }
      last = now
      onChange(next)
    }
    const up = (e: PointerEvent) => {
      pts.delete(e.pointerId)
      last = pts.size ? summary() : null
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = rect()
      zoomTo(frameRef.current.scale * Math.exp(-e.deltaY * 0.0015), (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height)
    }
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      el.removeEventListener('wheel', wheel)
    }
    // zoomTo and the limits only depend on the source, which keys this component.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source])

  // The slider runs on a log scale, so each step feels the same at every zoom.
  const toSlider = (s: number) => Math.log(s / minScale) / Math.log(maxScale / minScale)
  const fromSlider = (v: number) => minScale * Math.pow(maxScale / minScale, v)

  /** The picture placed in a square of `side` px. */
  const placed = (side: number) => ({
    position: 'absolute' as const,
    left: frame.x * side,
    top: frame.y * side,
    width: source.w * frame.scale * side,
    height: source.h * frame.scale * side,
    maxWidth: 'none',
  })

  return (
    <div className="flex flex-wrap items-start gap-5">
      <div>
        <div
          ref={box}
          className="logo-crop relative overflow-hidden"
          style={{ width: 220, height: 220, borderRadius: 40, touchAction: 'none', cursor: 'grab' }}
          role="img"
          aria-label={t('Drag to move it, and pinch, scroll or use the slider to zoom, until the square looks right.')}
        >
          <img src={source.url} alt="" draggable={false} style={placed(220)} />
        </div>
        <div className="mt-3 flex w-[220px] items-center gap-2">
          <button
            type="button"
            onClick={() => zoomTo(frame.scale / 1.25)}
            className="mono grid h-7 w-7 place-items-center border border-edge text-ink-dim hover:text-ink"
            aria-label={t('Zoom out')}
          >
            −
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.001}
            value={toSlider(frame.scale)}
            onChange={(e) => zoomTo(fromSlider(Number(e.target.value)))}
            className="min-w-0 flex-1 accent-[color:var(--color-cyan)]"
            aria-label={t('Zoom')}
          />
          <button
            type="button"
            onClick={() => zoomTo(frame.scale * 1.25)}
            className="mono grid h-7 w-7 place-items-center border border-edge text-ink-dim hover:text-ink"
            aria-label={t('Zoom in')}
          >
            +
          </button>
        </div>
        <button
          type="button"
          onClick={() => onChange(fit)}
          className="mono mt-2 text-[10px] uppercase tracking-[0.14em] text-ink-faint hover:text-ink"
        >
          {t('Fit')}
        </button>
      </div>

      <div className="flex flex-wrap items-end gap-5 pt-1">
        {[
          [62, t('Airline page')],
          [40, t('Lists')],
          [28, t('Small')],
        ].map(([size, label]) => {
          const s = size as number
          const inner = s - 2 * logoPadding(s)
          return (
            <div key={s} className="flex flex-col items-center gap-1.5">
              <div
                className="mark mark-logo"
                style={{ width: s, height: s, borderRadius: Math.round(s * 0.18), padding: logoPadding(s) }}
              >
                <div className="relative overflow-hidden" style={{ width: inner, height: inner }}>
                  <img src={source.url} alt="" draggable={false} style={placed(inner)} />
                </div>
              </div>
              <span className="mono text-[10px] uppercase tracking-[0.12em] text-ink-faint">{label as string}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
