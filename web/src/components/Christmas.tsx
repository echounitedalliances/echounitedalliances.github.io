import { useEffect, useRef, useState } from 'react'
import { CHRISTMAS_THEME } from '../lib/site'
import { applyPreviewCodeFromUrl, hasPreviewAccess } from '../lib/preview'
import { prefersReducedMotion } from '../lib/motion'

/**
 * Whether this visitor gets the Christmas look (CHRISTMAS_THEME in
 * lib/site.ts). While it is 'preview', a ?preview=CODE visit unlocks it here
 * as well as anywhere else the code applies. Effects run children-first, so
 * a locked Airline of the Week has already taken the code out of the URL by
 * the time this one looks -- hence the storage check after it.
 *
 * While on, it puts .xmas on <html>, which is what the colour overrides in
 * styles.css hang off.
 */
export function useChristmas(): boolean {
  const [on, setOn] = useState(
    () => CHRISTMAS_THEME === 'on' || (CHRISTMAS_THEME === 'preview' && hasPreviewAccess()),
  )

  useEffect(() => {
    if (on || CHRISTMAS_THEME !== 'preview') return
    if (applyPreviewCodeFromUrl() || hasPreviewAccess()) setOn(true)
  }, [on])

  useEffect(() => {
    const root = document.documentElement
    root.classList.toggle('xmas', on)
    return () => root.classList.remove('xmas')
  }, [on])

  return on
}

const BULB_COLOURS = ['#FF4D5E', '#3DDC84', '#FFD166', '#5AB0FF']
const BULBS = 44

/**
 * A string of lights across the top of the page, in the sticky strip above
 * the bar -- not in the bar itself, which is drawn in difference mode and
 * would turn every colour into its opposite over a light section.
 */
export function ChristmasLights() {
  return (
    <div className="xmas-lights" aria-hidden="true">
      {Array.from({ length: BULBS }, (_, i) => (
        <span
          key={i}
          className="xmas-bulb"
          style={{
            left: `${((i + 0.5) / BULBS) * 100}%`,
            color: BULB_COLOURS[i % BULB_COLOURS.length],
            animationDelay: `${((i * 7) % 11) * 0.23}s`,
          }}
        />
      ))}
    </div>
  )
}

type Flake = { x: number; y: number; r: number; vy: number; sway: number; phase: number }

/**
 * Light snow over the page. A canvas, so a few hundred flakes cost one draw
 * per frame instead of a few hundred elements; pointer-events off, so it
 * never takes a click. Skipped entirely for reduced motion.
 */
export function Snowfall() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas || prefersReducedMotion()) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let w = 0
    let h = 0
    let flakes: Flake[] = []
    const make = (anywhere: boolean): Flake => ({
      x: Math.random() * w,
      y: anywhere ? Math.random() * h : -4,
      r: 0.6 + Math.random() * 1.8,
      vy: 0.25 + Math.random() * 0.75,
      sway: 0.2 + Math.random() * 0.6,
      phase: Math.random() * Math.PI * 2,
    })
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      w = window.innerWidth
      h = window.innerHeight
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const want = Math.min(160, Math.round((w * h) / 12000))
      flakes = Array.from({ length: want }, () => make(true))
    }
    resize()
    window.addEventListener('resize', resize)

    let raf = 0
    let t = 0
    const frame = () => {
      t += 0.01
      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = 'rgba(255, 255, 255, 0.8)'
      ctx.beginPath()
      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i]
        f.y += f.vy
        f.x += Math.sin(t + f.phase) * f.sway * 0.5
        if (f.y > h + 4) flakes[i] = make(false)
        else {
          ctx.moveTo(f.x + f.r, f.y)
          ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2)
        }
      }
      ctx.fill()
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)

    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
    }
  }, [])

  return <canvas ref={ref} className="xmas-snow" aria-hidden="true" />
}
