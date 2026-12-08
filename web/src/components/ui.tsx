import { Link } from 'react-router-dom'
import type { Airline } from '../lib/types'
import { accentOf, flag, initials, num } from '../lib/format'
import EchoMark from './EchoMark'
import { useT } from '../lib/i18n'
import { divisionPath } from '../lib/alliance'
import { useLogo } from '../lib/logos'

/**
 * A carrier's identity: the logo its claimant uploaded and an admin approved
 * (68_airline_logos.sql), or, until then, its code on its division's accent.
 */
/** Room around an uploaded logo inside its tile: 8% of the tile, in pixels. */
export const logoPadding = (size: number) => Math.max(2, Math.round(size * 0.08))

export function Mark({
  airline,
  size = 40,
}: {
  airline: Pick<Airline, 'airline_code' | 'carrier_code' | 'accent_color'> & { uid?: string }
  size?: number
}) {
  const accent = accentOf(airline)
  const logo = useLogo(airline.uid)
  if (logo) {
    return (
      <div
        className="mark mark-logo"
        style={{ width: size, height: size, borderRadius: Math.round(size * 0.18), padding: logoPadding(size) }}
        aria-hidden="true"
      >
        <img src={logo} alt="" loading="lazy" decoding="async" width={size} height={size} />
      </div>
    )
  }
  return (
    <div
      className="mark"
      style={{
        width: size,
        height: size,
        background: `linear-gradient(140deg, ${accent}, ${accent}88)`,
        fontSize: Math.round(size * 0.36),
        borderRadius: Math.round(size * 0.18),
      }}
      aria-hidden="true"
    >
      {initials(airline.airline_code, airline.carrier_code)}
    </div>
  )
}

export function Stat({
  value,
  label,
  accent,
}: {
  value: string | number
  label: string
  accent?: string
}) {
  const t = useT()
  return (
    <div className="px-4 py-3">
      <div
        className="mono text-2xl leading-tight"
        style={accent ? { color: accent } : undefined}
      >
        {typeof value === 'number' ? num(value) : value}
      </div>
      <div className="mt-1 text-[11px] uppercase tracking-[0.09em] text-ink-faint">
        {t(label)}
      </div>
    </div>
  )
}

export function DivisionChip({
  code,
  name,
  accent,
}: {
  code: string
  name: string
  accent: string
}) {
  return (
    <Link
      to={divisionPath(code)}
      className="mono inline-flex items-center gap-1.5 border px-2 py-0.5 text-[10px] uppercase tracking-[0.12em] transition-colors"
      style={{ color: accent, borderColor: `${accent}55` }}
    >
      <span
        className="inline-block h-1.5 w-1.5 rounded-full"
        style={{ background: accent }}
      />
      {name}
    </Link>
  )
}

/** One carrier in a list or grid. Same object everywhere it appears. */
export function AirlineCard({ a }: { a: Airline }) {
  const t = useT()
  const accent = accentOf(a)
  return (
    <Link
      to={divisionPath(a.division_code, a.airline_slug)}
      className="panel lift group flex items-start gap-3 p-4"
      style={{ ['--card-accent' as string]: accent }}
    >
      <Mark airline={a} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate font-medium text-ink">
            {a.airline_name?.trim() || t('Unnamed carrier')}
          </span>
          <span className="mono shrink-0 text-[11px] text-ink-faint">
            {a.carrier_code}
          </span>
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-faint">
          <span style={{ color: accent }}>{a.division_name}</span>
          {a.airline_country && (
            <span>
              {flag(a.airline_country)} {a.airline_country}
            </span>
          )}
        </div>
        <div className="mono mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-dim">
          <span>{t('{n} aircraft', { n: num(a.fleet_size) })}</span>
          <span>{t('{n} routes', { n: num(a.routes) })}</span>
          <span>{t('{n} destinations', { n: num(a.destinations) })}</span>
        </div>
      </div>
    </Link>
  )
}

/**
 * Whatever we are waiting for, this is what waiting looks like.
 *
 * The wing holds still and the colour runs through it — white, a division,
 * white, the next — for as long as it takes. It is a CSS gradient under a
 * mask, so there is no frame loop and nothing to stop: it ends when the
 * element unmounts, which is when the thing finished loading.
 *
 * The label stays, and the colour runs through it too, off the same keyframes
 * as the wing -- so the same colour is in the word as is in the mark above it.
 * Every caller passes something specific ("Drawing the network", "Searching
 * 602 carriers", "Checking your session"), and knowing what is slow is worth
 * more than the two lines it costs.
 */
export function Loading({ label = 'Loading' }: { label?: string }) {
  const t = useT()
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col items-center justify-center gap-4 py-16"
    >
      <EchoMark height={28} color="transparent" className="echo-loader" />
      <p className="echo-loader-text mono text-[11px] uppercase tracking-[0.16em]">{t(label)}…</p>
    </div>
  )
}

export function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="panel p-8 text-center text-ink-dim">{children}</div>
  )
}

/** Shown when the Supabase environment variables are missing from the build. */
export function NotConfigured() {
  return (
    <div
      className="panel mx-auto my-16 max-w-xl p-6"
      style={{ overflowWrap: 'anywhere', wordBreak: 'break-word' }}
    >
      <h2 className="display mb-2 text-2xl">The database is not connected</h2>
      <p className="text-ink-dim">
        This build has no <code className="mono text-cyan">VITE_SUPABASE_URL</code> or{' '}
        <code className="mono text-cyan">VITE_SUPABASE_ANON_KEY</code>. Copy{' '}
        <code className="mono">web/.env.example</code> to{' '}
        <code className="mono">web/.env.local</code> and fill them in, or set them
        as repository variables for the GitHub Pages build.
      </p>
    </div>
  )
}
