import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { isConfigured, supabase } from '../lib/supabase'
import type { Division } from '../lib/types'
import { divisionPath } from '../lib/alliance'
import { SITE } from '../lib/site'
import { WRAPPED_ON } from '../lib/seasonal'
import { useAirportCount, useCarrierCount } from '../lib/carriers'
import { accentOf, dateLocale, num } from '../lib/format'
import { CountUp, Reveal } from '../lib/motion'
import { usePageTitle } from '../lib/pageMeta'
import { rich, useT } from '../lib/i18n'
import {
  AIRLINE_COUNTS,
  AOTW_2026,
  FLIGHTS_FROM,
  FLIGHTS_TO,
  MILESTONES,
  WRAPPED_YEAR,
} from '../lib/wrapped'
import NotFound from './NotFound'

/**
 * Echo 2026 Wrapped: the alliance's year, at /wrapped.
 *
 * Behind WRAPPED_2026 in lib/site.ts. The history (milestones, the weekly
 * airline counts, every Airline of the Week) is in lib/wrapped.ts; the
 * year-end figures and the top fives are read live.
 */

type DirRow = {
  airline_name: string | null
  carrier_code: string
  division_code: string
  division_name: string
  airline_slug: string
  accent_color: string | null
  fleet_size: number
  routes: number
  destinations: number
}
type AirportTop = { iata_code: string; city_name: string | null; weekly_departures: number; carriers: number }

const DIR_COLS = 'airline_name, carrier_code, division_code, division_name, airline_slug, accent_color, fleet_size, routes, destinations'

const monthDay = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' })

export default function Wrapped() {
  const t = useT()
  usePageTitle(WRAPPED_ON ? t('Echo {year} Wrapped', { year: WRAPPED_YEAR }) : null)
  const carriers = useCarrierCount()
  const airports = useAirportCount()
  const [divisions, setDivisions] = useState<Division[] | null>(null)
  const [fleets, setFleets] = useState<DirRow[]>([])
  const [networks, setNetworks] = useState<DirRow[]>([])
  const [reach, setReach] = useState<DirRow[]>([])
  const [hubs, setHubs] = useState<AirportTop[]>([])
  const [picks, setPicks] = useState<Map<string, DirRow>>(new Map())

  useEffect(() => {
    if (!WRAPPED_ON || !isConfigured) return
    const top = (col: 'fleet_size' | 'routes' | 'destinations') =>
      supabase.from('mv_airline_directory').select(DIR_COLS).order(col, { ascending: false }).limit(5)
    void Promise.all([
      supabase.from('v_division_summary').select('*').order('sort_order'),
      top('fleet_size'),
      top('routes'),
      top('destinations'),
      supabase
        .from('mv_airport_directory')
        .select('iata_code, city_name, weekly_departures, carriers')
        .order('weekly_departures', { ascending: false })
        .limit(5),
      supabase
        .from('mv_airline_directory')
        .select(DIR_COLS)
        .in('airline_slug', AOTW_2026.map((p) => p.airline_slug)),
    ]).then(([d, f, r, x, a, p]) => {
      setDivisions((d.data as Division[]) ?? [])
      setFleets((f.data as DirRow[]) ?? [])
      setNetworks((r.data as DirRow[]) ?? [])
      setReach((x.data as DirRow[]) ?? [])
      setHubs((a.data as AirportTop[]) ?? [])
      setPicks(new Map(((p.data as DirRow[]) ?? []).map((row) => [`${row.division_code}/${row.airline_slug}`, row])))
    })
  }, [])

  const totals = useMemo(
    () =>
      (divisions ?? []).reduce(
        (a, d) => ({ aircraft: a.aircraft + Number(d.aircraft), routes: a.routes + Number(d.routes) }),
        { aircraft: 0, routes: 0 },
      ),
    [divisions],
  )

  if (!WRAPPED_ON) return <NotFound />

  // The weekly record, then this week's live figure as the last bar.
  const series = [...AIRLINE_COUNTS, { date: 'now', airlines: carriers }]
  const peak = series.reduce((m, s, i) => (s.airlines > series[m].airlines ? i : m), 0)
  const max = Math.max(...series.map((s) => s.airlines))
  const flightsGrowth = Math.round(((FLIGHTS_TO.flights - FLIGHTS_FROM.flights) / FLIGHTS_FROM.flights) * 100)

  // Wins by division, for the line under the hall.
  const winsBy = AOTW_2026.reduce<Record<string, number>>((m, p) => ({ ...m, [p.division_code]: (m[p.division_code] ?? 0) + 1 }), {})
  const [topDivCode, topDivWins] = Object.entries(winsBy).sort((a, b) => b[1] - a[1])[0]
  const divName = (code: string) => divisions?.find((d) => d.division_code === code)?.division_name ?? code

  const board = (title: string, rows: DirRow[], value: (r: DirRow) => string) => (
    <div className="panel">
      <h3 className="eyebrow border-b border-edge-soft px-4 py-3 text-ink-faint">{title}</h3>
      <ol>
        {rows.map((r, i) => (
          <li key={`${r.division_code}/${r.airline_slug}`} className="flex items-baseline gap-3 border-b border-edge-soft px-4 py-2.5 last:border-b-0">
            <span className="mono w-4 shrink-0 text-[11px] text-ink-faint">{i + 1}</span>
            <Link to={divisionPath(r.division_code, r.airline_slug)} className="min-w-0 flex-1 truncate text-ink hover:text-cyan">
              {r.airline_name ?? r.carrier_code}
              <span className="ml-2 text-[11px]" style={{ color: accentOf(r) }}>{r.division_name}</span>
            </Link>
            <span className="mono shrink-0 text-[12px] text-ink-dim">{value(r)}</span>
          </li>
        ))}
        {rows.length === 0 && <li className="px-4 py-3 text-sm text-ink-faint">…</li>}
      </ol>
    </div>
  )

  return (
    <div className="wrapped mx-auto max-w-[1180px] px-4 py-8 sm:px-5 sm:py-14">
      {/* Opening ---------------------------------------------------------- */}
      <p className="eyebrow text-cyan">{t('Year in review')}</p>
      <h1 className="display mt-3 text-[clamp(44px,9vw,120px)] leading-[0.95]">
        {rich(t('Echo {year} {wrapped}'), {
          year: String(WRAPPED_YEAR),
          wrapped: <span className="serif">{t('Wrapped')}</span>,
        })}
      </h1>
      <p className="mt-5 max-w-[60ch] text-lg text-ink-dim">
        {t('Founded in March with three airlines. Ending the year with ten divisions, a website, and a network that spans the planet. This is how 2026 went.')}
      </p>

      {/* The year in five numbers --------------------------------------- */}
      <div className="mt-12 grid grid-cols-2 gap-x-6 gap-y-8 border-y border-edge-soft py-8 sm:grid-cols-3 lg:grid-cols-5">
        {[
          [t('Divisions'), divisions?.length ?? 10],
          [t('Airlines'), carriers],
          [t('Aircraft'), totals.aircraft],
          [t('Routes'), totals.routes],
          [t('Airports'), airports],
        ].map(([label, n]) => (
          <div key={label as string}>
            <div className="display text-[clamp(30px,4vw,48px)] text-heading">
              <CountUp to={Number(n)} format={num} />
            </div>
            <div className="eyebrow mt-1 text-ink-faint">{label}</div>
          </div>
        ))}
      </div>

      {/* Growth ----------------------------------------------------------- */}
      <Reveal as="section" className="mt-16">
        <p className="eyebrow text-ink-faint">{t('Growth')}</p>
        <h2 className="display mt-2 text-[clamp(28px,4vw,44px)]">
          {rich(t('From {from} airlines to {to}'), {
            from: num(AIRLINE_COUNTS[0].airlines),
            to: <span className="serif">{num(carriers)}</span>,
          })}
        </h2>
        <p className="mt-3 max-w-[62ch] text-ink-dim">
          {t('The airline count after each weekly load since September. Flights a week went from {from} to {to}, up {pct}%.', {
            from: num(FLIGHTS_FROM.flights),
            to: num(FLIGHTS_TO.flights),
            pct: flightsGrowth,
          })}
        </p>
        <div className="wrapped-bars mt-8" role="img" aria-label={series.map((s) => `${s.date === 'now' ? t('now') : monthDay(s.date)}: ${num(s.airlines)}`).join(', ')}>
          {series.map((s, i) => {
            const labelled = i === 0 || i === peak || i === series.length - 1
            return (
              <div key={s.date} className="wrapped-bar-col" title={`${s.date === 'now' ? t('now') : monthDay(s.date)} · ${num(s.airlines)}`}>
                <span className={`mono text-[11px] ${labelled ? 'text-ink' : 'wrapped-bar-hover text-ink-dim'}`}>{num(s.airlines)}</span>
                <div className="wrapped-bar-track">
                  <div
                    className={`wrapped-bar ${s.date === 'now' ? 'wrapped-bar-now' : ''}`}
                    // From 500 up, so the differences between weeks can be seen.
                    style={{ height: `${Math.max(4, ((s.airlines - 500) / (max - 500)) * 100)}%` }}
                  />
                </div>
                <span className={`wrapped-bar-date mono mt-2 text-[10px] uppercase tracking-[0.08em] text-ink-faint ${labelled ? '' : 'wrapped-bar-date-minor'}`}>
                  {s.date === 'now' ? t('now') : monthDay(s.date)}
                </span>
              </div>
            )
          })}
        </div>
        <p className="mono mt-2 text-[10px] uppercase tracking-[0.12em] text-ink-faint">{t('Bars start at 500 airlines')}</p>
      </Reveal>

      {/* Milestones ------------------------------------------------------- */}
      <Reveal as="section" className="mt-20">
        <p className="eyebrow text-ink-faint">{t('The year')}</p>
        <h2 className="display mt-2 text-[clamp(28px,4vw,44px)]">
          {rich(t('What happened in {year}'), { year: <span className="serif">{WRAPPED_YEAR}</span> })}
        </h2>
        <ol className="wrapped-timeline mt-8">
          {MILESTONES.map((m) => (
            <li key={m.date + m.text}>
              <span className="mono text-[11px] uppercase tracking-[0.12em] text-cyan">{monthDay(m.date)}</span>
              <span className="text-ink-dim">{t(m.text)}</span>
            </li>
          ))}
        </ol>
      </Reveal>

      {/* Airline of the Week hall ---------------------------------------- */}
      <Reveal as="section" className="mt-20">
        <p className="eyebrow text-ink-faint">{t('Airline of the Week')}</p>
        <h2 className="display mt-2 text-[clamp(28px,4vw,44px)]">
          {rich(t('{n} winners, one livery each'), { n: <span className="serif">{AOTW_2026.length}</span> })}
        </h2>
        <p className="mt-3 text-ink-dim">
          {t('{division} took {n} of them, more than any other division.', { division: divName(topDivCode), n: topDivWins })}
        </p>
        <ul className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {AOTW_2026.map((p, i) => {
            const live = picks.get(`${p.division_code}/${p.airline_slug}`)
            return (
              <li key={p.airline_slug}>
                <Link to={divisionPath(p.division_code, p.airline_slug)} className="panel group flex h-full flex-col p-4 transition-colors hover:border-edge">
                  <span className="mono text-[10px] uppercase tracking-[0.14em] text-ink-faint">#{i + 1}</span>
                  <div className="my-3 flex h-[64px] items-center justify-center">
                    {p.livery && (
                      <img src={`${import.meta.env.BASE_URL}${p.livery}`} alt="" loading="lazy" className="max-h-full max-w-full object-contain transition-transform group-hover:scale-105" />
                    )}
                  </div>
                  <span className="text-ink">{live?.airline_name ?? p.name}</span>
                  <span className="text-[11px]" style={{ color: live ? accentOf(live) : undefined }}>
                    {live?.division_name ?? divName(p.division_code)}
                  </span>
                  <span className="mono mt-1 text-[10px] text-ink-faint">{p.aircraft}</span>
                </Link>
              </li>
            )
          })}
        </ul>
      </Reveal>

      {/* The year's biggest ---------------------------------------------- */}
      <Reveal as="section" className="mt-20">
        <p className="eyebrow text-ink-faint">{t('The biggest')}</p>
        <h2 className="display mt-2 text-[clamp(28px,4vw,44px)]">
          {t('Who ends the year on top')}
        </h2>
        <div className="mt-8 grid gap-4 lg:grid-cols-2">
          {board(t('Biggest fleets'), fleets, (r) => t('{n} aircraft', { n: num(r.fleet_size) }))}
          {board(t('Most routes'), networks, (r) => t('{n} routes', { n: num(r.routes) }))}
          {board(t('Most destinations'), reach, (r) => t('{n} destinations', { n: num(r.destinations) }))}
          <div className="panel">
            <h3 className="eyebrow border-b border-edge-soft px-4 py-3 text-ink-faint">{t('Busiest airports')}</h3>
            <ol>
              {hubs.map((h, i) => (
                <li key={h.iata_code} className="flex items-baseline gap-3 border-b border-edge-soft px-4 py-2.5 last:border-b-0">
                  <span className="mono w-4 shrink-0 text-[11px] text-ink-faint">{i + 1}</span>
                  <Link to={`/airports/${h.iata_code}`} className="min-w-0 flex-1 truncate text-ink hover:text-cyan">
                    <span className="mono mr-2 text-cyan">{h.iata_code}</span>
                    {h.city_name}
                  </Link>
                  <span className="mono shrink-0 text-[12px] text-ink-dim">{t('{n}/wk', { n: num(h.weekly_departures) })}</span>
                </li>
              ))}
              {hubs.length === 0 && <li className="px-4 py-3 text-sm text-ink-faint">…</li>}
            </ol>
          </div>
        </div>
      </Reveal>

      {/* The divisions --------------------------------------------------- */}
      <Reveal as="section" className="mt-20">
        <p className="eyebrow text-ink-faint">{t('Divisions')}</p>
        <h2 className="display mt-2 text-[clamp(28px,4vw,44px)]">
          {rich(t('{n} divisions, one network'), { n: <span className="serif">{num(divisions?.length ?? 10)}</span> })}
        </h2>
        <ul className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {(divisions ?? []).map((d) => (
            <li key={d.division_code}>
              <Link
                to={divisionPath(d.division_code)}
                className="panel block h-full border-t-2 p-4"
                style={{ borderTopColor: accentOf(d) }}
              >
                <span className="text-ink">{d.division_name}</span>
                <span className="mono mt-2 block text-[11px] text-ink-faint">
                  {t('{n} airlines', { n: num(d.carriers) })}
                  <br />
                  {t('{n} aircraft', { n: num(d.aircraft) })}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </Reveal>

      {/* Your airline, and the close ------------------------------------- */}
      <Reveal as="section" className="mt-20 border-t border-edge-soft pt-14 text-center">
        <h2 className="display text-[clamp(32px,5vw,60px)]">
          {rich(t('Here is to {year}'), { year: <span className="serif">{WRAPPED_YEAR + 1}</span> })}
        </h2>
        <p className="mx-auto mt-4 max-w-[52ch] text-ink-dim">
          {t('Claimed your airline? Its own {year} Wrapped is waiting on its page, for you to see and share.', { year: WRAPPED_YEAR })}
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link to="/airlines" className="btn-primary mono px-5 py-2.5 text-[11px] uppercase tracking-[0.14em]">
            {t('Find your airline')}
          </Link>
          <Link
            to="/resonance"
            className="mono border border-edge px-5 py-2.5 text-[11px] uppercase tracking-[0.14em] text-ink hover:border-ink-faint"
          >
            {t('Claim your airline')}
          </Link>
          <a
            href={SITE.discordInvite}
            target="_blank"
            rel="noopener noreferrer"
            className="mono border border-edge px-5 py-2.5 text-[11px] uppercase tracking-[0.14em] text-ink hover:border-ink-faint"
          >
            {t('Join Discord')} ↗
          </a>
        </div>
      </Reveal>
    </div>
  )
}
