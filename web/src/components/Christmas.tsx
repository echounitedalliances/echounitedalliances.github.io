import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { CHRISTMAS_ON, TOUCHES_ON, WRAPPED_ON } from '../lib/seasonal'
import { prefersReducedMotion } from '../lib/motion'
import { useT } from '../lib/i18n'

/**
 * The Christmas pieces. Which of them show is decided once per visit in
 * lib/seasonal.ts, from the switches in lib/site.ts.
 */

/** Puts .xmas on <html> while the theme is on: the colour overrides in
 *  styles.css hang off it. Returns whether it is on. */
export function useChristmas(): boolean {
  useEffect(() => {
    if (!CHRISTMAS_ON) return
    const root = document.documentElement
    root.classList.add('xmas')
    return () => root.classList.remove('xmas')
  }, [])
  return CHRISTMAS_ON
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

/** Fired by the "snow" / "hohoho" easter egg; Snowfall turns it into a blizzard. */
const BLIZZARD = 'echo-blizzard'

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
    let base = 0
    let flakes: Flake[] = []
    // Until when the blizzard lasts, in performance.now() time.
    let stormUntil = 0
    const make = (anywhere: boolean, storm = false): Flake => ({
      x: Math.random() * w,
      y: anywhere ? Math.random() * h : -4,
      r: (storm ? 1.2 : 0.6) + Math.random() * (storm ? 2.6 : 1.8),
      vy: (storm ? 1.6 : 0.25) + Math.random() * (storm ? 2.4 : 0.75),
      sway: 0.2 + Math.random() * (storm ? 2.2 : 0.6),
      phase: Math.random() * Math.PI * 2,
    })
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      w = window.innerWidth
      h = window.innerHeight
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      base = Math.min(160, Math.round((w * h) / 12000))
      flakes = Array.from({ length: base }, () => make(true))
    }
    resize()
    window.addEventListener('resize', resize)

    const storm = () => {
      stormUntil = performance.now() + 7000
      for (let i = 0; i < base * 3; i++) flakes.push(make(true, true))
    }
    window.addEventListener(BLIZZARD, storm)

    let raf = 0
    let t = 0
    const frame = (now: number) => {
      t += 0.01
      const storming = now < stormUntil
      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = 'rgba(255, 255, 255, 0.8)'
      ctx.beginPath()
      for (let i = flakes.length - 1; i >= 0; i--) {
        const f = flakes[i]
        f.y += f.vy
        f.x += Math.sin(t + f.phase) * f.sway * 0.5 + (storming ? 1.2 : 0)
        if (f.y > h + 4 || f.x > w + 20) {
          // Once the storm is over, the extra flakes fall out and are not replaced.
          if (!storming && flakes.length > base) flakes.splice(i, 1)
          else flakes[i] = make(false, storming)
        } else {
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
      window.removeEventListener(BLIZZARD, storm)
    }
  }, [])

  return <canvas ref={ref} className="xmas-snow" aria-hidden="true" />
}

/** A Santa hat to perch on the Echo wing in the top bar. */
export function SantaHat() {
  if (!TOUCHES_ON) return null
  return (
    <svg className="xmas-hat" viewBox="0 0 24 20" width="17" height="14" aria-hidden="true">
      <path d="M3 15 C5 7 10 2 17 3 C20 3.5 21.5 6 21 9 C19.5 7 17.5 6.5 16 7.5 C18 10 18.5 12.5 18.5 15 Z" fill="#E3283B" />
      <rect x="1.5" y="14" width="18.5" height="4.5" rx="2.25" fill="#F6F4F0" />
      <circle cx="21" cy="9.5" r="2.6" fill="#F6F4F0" />
    </svg>
  )
}

/** A snowdrift along the footer's upper edge. */
export function FooterDrift() {
  if (!TOUCHES_ON) return null
  return <div className="xmas-drift" aria-hidden="true" />
}

const SLEIGH_KEY = 'eua-sleigh-seen'

/**
 * Santa's sleigh, once a visit: a silhouette crossing the top of the page a
 * few seconds after it opens. Not for reduced motion, and not again until
 * the next visit (sessionStorage).
 */
export function Sleigh() {
  const [fly, setFly] = useState(false)
  useEffect(() => {
    if (!TOUCHES_ON || prefersReducedMotion()) return
    try {
      if (sessionStorage.getItem(SLEIGH_KEY)) return
      sessionStorage.setItem(SLEIGH_KEY, '1')
    } catch {
      /* no storage: fly anyway */
    }
    const id = window.setTimeout(() => setFly(true), 4500)
    return () => window.clearTimeout(id)
  }, [])
  if (!fly) return null
  const deer = (x: number) => (
    <g key={x} transform={`translate(${x} 0)`}>
      <ellipse cx="10" cy="17" rx="8" ry="3.6" />
      <path d="M4 19 l-3 7 M7 20 l-1 7 M14 20 l2 7 M16 19 l4 6" strokeWidth="1.4" stroke="currentColor" fill="none" />
      <path d="M2.5 15 q-1.8 -4 0.5 -7" strokeWidth="2.6" stroke="currentColor" fill="none" />
      <circle cx="3" cy="7.5" r="2.4" />
      <path d="M3 5.5 l-1.5 -4 M1.6 2.5 l-2 0.5 M3.6 5.2 l2 -3.8 M5 2.5 l2 -0.4" strokeWidth="1" stroke="currentColor" fill="none" />
    </g>
  )
  return (
    <div className="xmas-sleigh" aria-hidden="true" onAnimationEnd={() => setFly(false)}>
      <svg viewBox="-2 0 152 34" width="152" height="34" fill="currentColor">
        {deer(0)}
        {deer(26)}
        <path d="M17 15 L60 20 M43 15 L60 20" stroke="currentColor" strokeWidth="0.8" />
        {/* Santa, his sack and the sleigh. */}
        <circle cx="76" cy="5" r="3.2" />
        <path d="M71 18 q1 -10 5 -10 q5 0 6 10 Z" />
        <circle cx="89" cy="11" r="5.5" />
        <path d="M60 18 h40 q2 0 2 3 v4 q0 3 -3 3 h-32 q-5 0 -7 -6 Z" />
        <path d="M58 31 h44 q4 0 5 -4" stroke="currentColor" strokeWidth="1.6" fill="none" />
      </svg>
    </div>
  )
}

/**
 * Typing "snow" or "hohoho" anywhere outside a text field sets off a
 * blizzard. Renders nothing.
 */
export function BlizzardKeys() {
  useEffect(() => {
    if (!TOUCHES_ON || !CHRISTMAS_ON) return
    let typed = ''
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return
      if (e.key.length !== 1) return
      typed = (typed + e.key.toLowerCase()).slice(-6)
      if (typed.endsWith('snow') || typed.endsWith('hohoho')) {
        typed = ''
        window.dispatchEvent(new Event(BLIZZARD))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return null
}

type T = ReturnType<typeof useT>

/** What the countdown says at a given moment, in the visitor's own time. */
export function seasonLine(now: Date, t: T): string | null {
  const y = now.getFullYear()
  const m = now.getMonth()
  const d = now.getDate()
  const left = (to: Date) => {
    const mins = Math.max(0, Math.floor((to.getTime() - now.getTime()) / 60000))
    return `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, '0')}m`
  }
  const daysTo = (to: Date) => Math.round((to.getTime() - new Date(y, m, d).getTime()) / 86400000)
  if (m === 0 && d === 1) return t('Happy New Year from Echo')
  if (m !== 11) return null
  if (d < 24) return t('{n} days to Christmas', { n: daysTo(new Date(y, 11, 25)) })
  if (d === 24) return t('Christmas Eve · {time} to go', { time: left(new Date(y, 11, 25)) })
  if (d === 25) return t('Merry Christmas from Echo')
  if (d < 31) return t('{n} days to {year}', { n: daysTo(new Date(y + 1, 0, 1)), year: y + 1 })
  return t("New Year's Eve · {time} to go", { time: left(new Date(y + 1, 0, 1)) })
}

/**
 * The countdown in the Travellers / Members strip: to Christmas, then to the
 * New Year, then gone after 1 January. It links to Echo 2026 Wrapped when
 * that is on for this visitor.
 */
export function SeasonCountdown() {
  const t = useT()
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 20000)
    return () => window.clearInterval(id)
  }, [])
  const line = seasonLine(now, t)
  if (!line) return null
  const body = (
    <>
      <span className="xmas-countdown-star" aria-hidden="true">✦</span>
      <span className="truncate">{line}</span>
      {WRAPPED_ON && <span className="hidden shrink-0 text-ink-dim sm:inline">· {t('2026 Wrapped')} →</span>}
    </>
  )
  const cls =
    'xmas-countdown mono ml-auto flex min-w-0 items-center gap-1.5 px-3 text-[10px] uppercase tracking-[0.14em] text-ink-faint'
  return WRAPPED_ON ? (
    <Link to="/wrapped" className={`${cls} hover:text-ink`}>
      {body}
    </Link>
  ) : (
    <span className={cls}>{body}</span>
  )
}
