import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import AdminAirlineEdit from '../components/AdminAirlineEdit'
import AdminMemberSiteEdit from '../components/AdminMemberSiteEdit'
import AirlineWrapped from '../components/AirlineWrapped'
import MemberSite from '../components/MemberSite'
import RouteMap from '../components/RouteMap'
import { Loading, Mark, NotConfigured } from '../components/ui'
import Pager, { usePaged } from '../components/Pager'
import { isConfigured, supabase } from '../lib/supabase'
import { airlineTimetable } from '../lib/schedule'
import type {
  Airline,
  Arc,
  FleetRow,
  MemberSiteRow,
  NetworkNode,
  RoutePairRow,
  TimetableRow,
} from '../lib/types'
import { accentOf, duration, flag, num, usd, weekdayInitials } from '../lib/format'
import { rich, useI18n } from '../lib/i18n'
import { composeProfile, type ProfileFacts } from '../lib/profile'
import { divisionFromUrl, divisionPath } from '../lib/alliance'
import { airlineTitle, usePageTitle } from '../lib/pageMeta'
import NotFound from './NotFound'

/**
 * Every route pair a carrier flies, busiest first. PostgREST returns at most
 * 1,000 rows a request and says nothing when it stops, and Ricky Airlines
 * alone flies 4,469 pairs, so this reads page after page until one comes back
 * short.
 */
async function allRoutePairs(uid: string): Promise<RoutePairRow[]> {
  const page = 1000
  const out: RoutePairRow[] = []
  for (let from = 0; ; from += page) {
    const { data, error } = await supabase
      .from('v_route_pairs')
      .select('airport_a, airport_b, departures_per_week, directions, sole_origin, fastest_minutes, cheapest_economy_usd')
      .eq('airline_uid', uid)
      .order('departures_per_week', { ascending: false })
      .order('airport_a')
      .order('airport_b')
      .range(from, from + page - 1)
    if (error || !data) break
    out.push(...(data as RoutePairRow[]))
    if (data.length < page) break
  }
  return out
}

export default function AirlinePage() {
  const { code: name = '', slug = '' } = useParams()
  const code = divisionFromUrl(name)
  const { lang, t } = useI18n()
  const [a, setA] = useState<Airline | null>(null)
  usePageTitle(a && airlineTitle(a.airline_name ?? a.carrier_code, a.carrier_code, a.division_name))
  const [fleet, setFleet] = useState<FleetRow[]>([])
  const [routes, setRoutes] = useState<RoutePairRow[]>([])
  // City pairs it holds with nothing to sell: opened in the game with no
  // flights, or flights with no aircraft. The game counts them as routes.
  const [idleRoutes, setIdleRoutes] = useState<{ airport_a: string; airport_b: string; reason: string }[]>([])
  const [arcs, setArcs] = useState<Arc[]>([])
  const [nodes, setNodes] = useState<NetworkNode[]>([])
  const [missing, setMissing] = useState(false)
  /** The member-built website covering this carrier, if there is one. */
  const [site, setSite] = useState<MemberSiteRow | null>(null)
  const [timetable, setTimetable] = useState<TimetableRow[] | null>(null)
  const [ttAirport, setTtAirport] = useState<string>('')
  /** True when the unfiltered timetable came back at the server's row cap. */
  const [ttCapped, setTtCapped] = useState(false)

  /**
   * The map answers two different questions and they need different data.
   *
   * "airline" is this carrier's own routes — what the page is about, and the
   * default. "division" is everything its division flies, which is a much
   * bigger set and comes from its own materialised view, so it is fetched
   * once on demand rather than on every page load.
   */
  const [mapMode, setMapMode] = useState<'airline' | 'division'>('airline')
  const [divArcs, setDivArcs] = useState<Arc[] | null>(null)
  const [divNodes, setDivNodes] = useState<NetworkNode[]>([])
  const [divLoading, setDivLoading] = useState(false)
  /** Which route the timetable is pinned to, if any. */
  const [ttRoute, setTtRoute] = useState<{ a: string; b: string } | null>(null)
  const timetableRef = useRef<HTMLElement>(null)

  // Up here with the other hooks on purpose. This component returns early
  // twice below -- not configured, and still loading -- so a hook called
  // further down runs on some renders and not others, which is exactly the
  // "rendered more hooks than during the previous render" crash.
  const fleetPage = usePaged(fleet)
  const routePage = usePaged(routes)
  const timetablePage = usePaged(timetable ?? [])

  // The generated description in another language is written here from its
  // figures (lib/profile.ts); English, and anything an admin wrote, is shown
  // as it comes.
  const [facts, setFacts] = useState<ProfileFacts | null>(null)
  useEffect(() => {
    setFacts(null)
    if (!isConfigured || !a || lang === 'en' || a.description_is_custom) return
    let dead = false
    void supabase.rpc('airline_profile_facts', { p_uid: a.uid }).then(({ data }) => {
      if (!dead) setFacts((data as ProfileFacts | null) ?? null)
    })
    return () => {
      dead = true
    }
  }, [a?.uid, a?.description_is_custom, lang]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!isConfigured) return
    setA(null)
    setMissing(false)
    setSite(null)
    setMapMode('airline')
    setDivArcs(null)
    setDivNodes([])
    setTtAirport('')
    setTtRoute(null)
    void (async () => {
      const { data } = await supabase
        .from('v_airline_profile')
        .select('*')
        .eq('division_code', code)
        .eq('airline_slug', slug)
        .maybeSingle()
      const air = data as Airline | null
      if (!air) {
        setMissing(true)
        return
      }
      setA(air)

      // The idle pairs come on their own: the slowest of these by far, and
      // not something the fleet, routes or map should wait for.
      void supabase
        .from('v_airline_idle_routes')
        .select('airport_a, airport_b, reason')
        .eq('airline_uid', air.uid)
        .order('airport_a')
        .order('airport_b')
        .then(({ data: idle }) =>
          setIdleRoutes((idle as { airport_a: string; airport_b: string; reason: string }[]) ?? []),
        )

      const [f, r, w] = await Promise.all([
        supabase
          .from('v_fleet')
          .select('aircraft_model, manufacturer, aircraft_count')
          .eq('airline_uid', air.uid)
          .order('aircraft_count', { ascending: false }),
        // v_route_pairs, not v_routes: the latter is one row per direction, so
        // the table showed every route twice with half its departures each.
        // Every route, not the busiest 400: that cap hid the quietest routes of
        // 208 carriers -- EUA's thrice-weekly London-Sao Paulo among them --
        // from the table, the map and the count (8 December 2026).
        allRoutePairs(air.uid),
        // Most carriers have no site of their own, so this returns no rows
        // far more often than it returns one.
        supabase.rpc('airline_site', { p_uid: air.uid }),
      ])
      const routeRows = r
      setFleet((f.data as FleetRow[]) ?? [])
      setRoutes(routeRows)
      setSite(((w.data as MemberSiteRow[]) ?? [])[0] ?? null)

      // Draw this carrier's own network: look up the coordinates for the
      // airports it actually touches, then build arcs from its routes.
      const codes = Array.from(
        new Set(routeRows.flatMap((x) => [x.airport_a, x.airport_b])),
      )
      if (codes.length) {
        // In batches: a carrier can touch over a thousand airports, and one
        // in.(...) list that long makes a URL the server refuses.
        const batches: string[][] = []
        for (let i = 0; i < codes.length; i += 250) batches.push(codes.slice(i, i + 250))
        const found = await Promise.all(
          batches.map((batch) =>
            supabase
              .from('mv_airport_directory')
              .select('iata_code, city_name, country_code, latitude, longitude, weekly_departures, carriers, hub_for')
              .in('iata_code', batch),
          ),
        )
        const byCode = new Map(
          found.flatMap((res) => (res.data as NetworkNode[]) ?? []).map((p) => [p.iata_code, p]),
        )
        setNodes(Array.from(byCode.values()).filter((p) => p.latitude != null))
        const accent = accentOf(air)
        setArcs(
          routeRows
            .map((x) => {
              const o = byCode.get(x.airport_a)
              const d = byCode.get(x.airport_b)
              if (!o || !d || o.latitude == null || d.latitude == null) return null
              return {
                origin_iata: x.airport_a,
                destination_iata: x.airport_b,
                division_code: air.division_code,
                weekly_departures: x.departures_per_week,
                carriers: 1,
                origin_lat: o.latitude,
                origin_lon: o.longitude,
                dest_lat: d.latitude,
                dest_lon: d.longitude,
                accent_color: accent,
              } as Arc
            })
            .filter(Boolean) as Arc[],
        )
      }
    })()
  }, [code, slug])

  if (!isConfigured) return <NotConfigured />
  /**
   * The timetable, fetched for whatever is currently selected.
   *
   * It used to be fetched once, unfiltered, and narrowed in the browser. That
   * quietly lied: PostgREST caps a result at 1,000 rows and does not say so,
   * and this carrier files 2,790 services — so everything alphabetically after
   * HAN was missing, and asking for SGN's departures returned nothing from an
   * airport it serves 140 times a week.
   *
   * Filtering on the server instead means each scope is complete. Only the
   * unfiltered view can still hit the cap, and it now admits it.
   */
  useEffect(() => {
    if (!isConfigured || !a) return
    let cancelled = false
    setTimetable(null)
    void (async () => {
      // From Storage, written by the weekly build (lib/schedule.ts): the
      // whole timetable in one file, so no scope is cut short any more.
      const rows = await airlineTimetable(a.uid, ttRoute ? ttRoute.a : ttAirport || null, ttRoute ? ttRoute.b : null)
      if (cancelled) return
      setTimetable(rows)
      setTtCapped(false)
    })()
    return () => {
      cancelled = true
    }
  }, [a, ttAirport, ttRoute])

  // Fetched the first time Division mode is asked for, and kept. The whole
  // division is a much bigger draw than one carrier's routes and most visitors
  // never switch, so it does not belong in the page's initial load.
  useEffect(() => {
    if (!isConfigured || mapMode !== 'division' || divArcs || !a) return
    let cancelled = false
    setDivLoading(true)
    void (async () => {
      const { data } = await supabase.rpc('division_arcs', {
        p_division: a.division_code,
        p_limit: 700,
      })
      if (cancelled) return
      const list = (data as Arc[]) ?? []
      setDivArcs(list)
      const codes = Array.from(
        new Set(list.flatMap((x) => [x.origin_iata, x.destination_iata])),
      ).slice(0, 700)
      if (codes.length) {
        const { data: pts } = await supabase
          .from('mv_airport_directory')
          .select('iata_code, city_name, country_code, latitude, longitude, weekly_departures, carriers, hub_for')
          .in('iata_code', codes)
        if (!cancelled) {
          setDivNodes(((pts as NetworkNode[]) ?? []).filter((p) => p.latitude != null))
        }
      }
      if (!cancelled) setDivLoading(false)
    })()
    return () => {
      cancelled = true
    }
  }, [mapMode, divArcs, a])

  if (missing) return <NotFound />
  if (!a) return <Loading label="Loading carrier" />

  const accent = accentOf(a)
  const named = a.airline_name?.trim()
  const DAYS = weekdayInitials()
  // Already scoped by the query above — a second pass here would only be a
  // chance for the two to disagree.
  const shown = timetable ?? []

  // Not memoised, and not a hook: everything below here sits after the early
  // returns above, where a hook would change the call order between renders.
  // It is a filter over at most 400 rows.
  const airportRoutes = !ttAirport
    ? []
    : routes
        .filter((r) => r.airport_a === ttAirport || r.airport_b === ttAirport)
        .map((r) => ({ ...r, other: r.airport_a === ttAirport ? r.airport_b : r.airport_a }))
        .sort((x, y) => y.departures_per_week - x.departures_per_week)

  const showFullTimetable = (other: string) => {
    setTtRoute({ a: ttAirport, b: other })
    // The timetable is a long way down the page; jumping to it is the point of
    // the button. A timeout rather than requestAnimationFrame, because this
    // only needs React to have committed the state, not a painted frame --
    // and rAF does not fire at all in a backgrounded tab, which would leave
    // the button silently doing nothing.
    let smooth = true
    try {
      smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    } catch {
      /* older browsers: scroll smoothly */
    }
    window.setTimeout(
      () =>
        timetableRef.current?.scrollIntoView({
          behavior: smooth ? 'smooth' : 'auto',
          block: 'start',
        }),
      0,
    )
  }

  return (
    <div>
      <section className="relative overflow-hidden border-b border-edge-soft">
        <div
          className="pointer-events-none absolute inset-0"
          style={{ background: `radial-gradient(700px 320px at 80% 25%, ${accent}18, transparent 70%)` }}
        />
        <div className="mx-auto grid max-w-[1180px] gap-8 px-4 py-8 sm:px-5 sm:py-12 lg:grid-cols-[1.05fr_.95fr]">
          <div>
            <Link
              to={divisionPath(a.division_code)}
              className="mono text-[11px] uppercase tracking-[0.14em]"
              style={{ color: accent }}
            >
              ← {t('{division} division', { division: a.division_name })}
            </Link>

            <div className="mt-5 flex items-start gap-4">
              <Mark airline={a} size={62} />
              <div className="min-w-0">
                <h1 className="display text-[clamp(32px,4.6vw,52px)]">
                  {named || t('Unnamed carrier')}
                </h1>
                <div className="mono mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-ink-faint">
                  <span style={{ color: accent }}>{a.carrier_code}</span>
                  {a.airline_code && a.airline_code !== a.carrier_code && (
                    <span>{t('in-game code {code}', { code: a.airline_code })}</span>
                  )}
                  {a.airline_country && (
                    <span>{flag(a.airline_country)} {a.airline_country}</span>
                  )}
                  {a.is_division_leader && (
                    <span className="border border-edge px-2 py-0.5 uppercase tracking-[0.12em]">
                      {t('Division leader')}
                    </span>
                  )}
                  {/* Renders nothing unless the signed-in account is an admin. */}
                  <AdminAirlineEdit airline={a} onSaved={setA} />
                </div>
              </div>
            </div>

            {a.description && (
              <p className="mt-5 max-w-[62ch] text-lg text-ink-dim">
                {facts ? composeProfile(facts, t) : a.description}
              </p>
            )}

            <div className="mt-8 grid grid-cols-2 gap-x-8 gap-y-4 sm:grid-cols-4">
              {[
                [t('Aircraft'), num(a.fleet_size)],
                [t('Types'), num(a.aircraft_types)],
                [t('Routes'), num(a.routes)],
                [t('Destinations'), num(a.destinations)],
              ].map(([l, v]) => (
                <div key={l}>
                  <div className="mono text-2xl" style={{ color: accent }}>{v}</div>
                  <div className="text-[11px] uppercase tracking-[0.09em] text-ink-faint">{l}</div>
                  {/* Routes counts what departs, as the map does (75_routes_with_departures.sql);
                      the game's own count also has the pairs listed under "Not flying". */}
                  {l === t('Routes') && idleRoutes.length > 0 && (
                    <a href="#not-flying" className="text-[11px] text-ink-faint hover:text-ink-dim">
                      {t('+{n} not flying', { n: num(idleRoutes.length) })}
                    </a>
                  )}
                </div>
              ))}
            </div>

            {a.hubs && a.hubs.length > 0 && (
              <div className="mt-7">
                <div className="eyebrow mb-2 text-ink-faint">{t('Hubs')}</div>
                <div className="flex flex-wrap gap-2">
                  {a.hubs.map((h) => (
                    <Link
                      key={h}
                      to={`/airports/${h}`}
                      className="mono border px-2.5 py-1 text-[12px] transition-colors"
                      style={{ borderColor: `${accent}44`, color: accent }}
                    >
                      {h}
                    </Link>
                  ))}
                </div>
              </div>
            )}

            {/* Booking handoff: their own site if they have one, otherwise say so. */}
            <div className="mt-8 flex flex-wrap items-center gap-3">
              {a.booking_url ? (
                <a
                  href={a.booking_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mono px-5 py-2.5 text-[11px] uppercase tracking-[0.14em] text-[#050505]"
                  style={{ background: accent }}
                >
                  {t('Book with {airline}', { airline: named ?? a.carrier_code })} ↗
                </a>
              ) : site ? (
                <MemberSite site={site} accent={accent} />
              ) : (
                <span className="mono border border-edge px-5 py-2.5 text-[11px] uppercase tracking-[0.14em] text-ink-faint">
                  {t('Contact airline for booking')}
                </span>
              )}
              {/* Only when no member site is shown: website_url mirrors that
                  same address, and a bare link to it would step around the
                  notice the button exists to give. */}
              {a.website_url && !site && (
                <a
                  href={a.website_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mono text-[11px] uppercase tracking-[0.14em] text-cyan"
                >
                  {t('Website')} ↗
                </a>
              )}
              {/* Renders nothing unless the signed-in account is an admin. */}
              <AdminMemberSiteEdit
                airline={a}
                site={site}
                accent={accent}
                onSaved={(s) => {
                  setSite(s)
                  // website_url follows the website, so read the carrier back
                  // too: a removed website must not linger as a bare link.
                  void (async () => {
                    const { data } = await supabase
                      .from('v_airline_profile')
                      .select('*')
                      .eq('uid', a.uid)
                      .maybeSingle()
                    if (data) setA(data as Airline)
                  })()
                }}
              />
            </div>
          </div>

          <div>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex gap-2">
                {(['airline', 'division'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setMapMode(m)
                      // The clicked airport belongs to whichever network was
                      // on screen; carrying it across modes would open a
                      // routes panel for an airport this carrier may not serve.
                      setTtAirport('')
                    }}
                    aria-pressed={mapMode === m}
                    className={`chip ${mapMode === m ? 'chip-on' : ''}`}
                  >
                    {m === 'airline' ? named || t('This carrier') : t('{division} division', { division: a.division_name })}
                  </button>
                ))}
              </div>
              {mapMode === 'division' && divLoading && (
                <span className="mono text-[10px] uppercase tracking-[0.14em] text-ink-faint">
                  {t('Drawing the division…')}
                </span>
              )}
            </div>

            <RouteMap
              arcs={mapMode === 'division' ? (divArcs ?? []) : arcs}
              nodes={mapMode === 'division' ? divNodes : nodes}
              // A carrier's own map draws every route it flies; the default
              // cap of 400 hid the rest of 208 carriers' networks.
              maxArcs={mapMode === 'division' ? 700 : Math.max(400, arcs.length)}
              className="w-full"
              zoomOnFocus
              focusedAirport={ttAirport || null}
              onPickAirport={(iata) => {
                setTtAirport(iata)
                setTtRoute(null)
              }}
            />
            <p className="mono mt-1 text-center text-[10px] uppercase tracking-[0.16em] text-ink-faint">
              {mapMode === 'division'
                ? t('{n} city pairs across {division}', { n: num((divArcs ?? []).length), division: a.division_name })
                : t('{n} routes · click an airport for its routes', { n: num(routes.length) })}
            </p>

            {/* Airline mode only: the division network is not this carrier's,
                so a list of "its" routes from an airport would be a lie. */}
            {mapMode === 'airline' && ttAirport && (
              <div className="panel mt-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-edge-soft px-4 py-3">
                  <h3 className="mono text-[11px] uppercase tracking-[0.14em] text-ink">
                    {airportRoutes.length > 0 ? (
                      rich(
                        airportRoutes.length === 1
                          ? t('{n} route from {airport}', { n: 1 })
                          : t('{n} routes from {airport}', { n: num(airportRoutes.length) }),
                        { airport: <span className="text-cyan">{ttAirport}</span> },
                      )
                    ) : (
                      rich(t('Nothing from {airport}'), { airport: <span className="text-cyan">{ttAirport}</span> })
                    )}
                  </h3>
                  <button
                    onClick={() => setTtAirport('')}
                    className="mono text-[10px] uppercase tracking-[0.12em] text-ink-faint hover:text-ink"
                  >
                    {t('Clear')}
                  </button>
                </div>

                {airportRoutes.length === 0 ? (
                  <p className="px-4 py-5 text-sm text-ink-dim">
                    {t('{airline} does not serve {airport}.', { airline: named || t('This carrier'), airport: ttAirport })}
                  </p>
                ) : (
                  <ul className="max-h-[320px] overflow-auto">
                    {airportRoutes.map((r) => (
                      <li
                        key={`${r.airport_a}-${r.airport_b}`}
                        className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-edge-soft px-4 py-3 last:border-b-0"
                      >
                        <span className="mono text-sm text-ink">
                          {ttAirport}
                          <span className="text-ink-faint"> {r.directions === 1 ? '→' : '⇄'} </span>
                          <Link to={`/airports/${r.other}`} className="hover:text-cyan">
                            {r.other}
                          </Link>
                        </span>
                        <span className="mono text-[11px] text-ink-faint">
                          {t('{n}/wk', { n: r.departures_per_week })} · {duration(r.fastest_minutes)}
                          {r.cheapest_economy_usd != null && ` · ${t('from {price}', { price: usd(r.cheapest_economy_usd) })}`}
                        </span>
                        <button
                          onClick={() => showFullTimetable(r.other)}
                          className="mono ml-auto border border-edge px-2.5 py-1 text-[10px] uppercase tracking-[0.12em] text-ink-dim transition-colors hover:border-accent hover:text-ink"
                        >
                          {t('Show full timetable')}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Renders nothing unless AIRLINE_WRAPPED_2026 is on for this visitor. */}
      <AirlineWrapped a={a} weeklyDepartures={routes.reduce((n, r) => n + r.departures_per_week, 0)} />

      <section className="mx-auto grid max-w-[1180px] gap-10 px-4 py-8 sm:px-5 sm:py-14 lg:grid-cols-2">
        <div>
          <h2 className="display text-2xl">{t('Fleet')}</h2>
          <p className="mt-1 text-ink-faint">
            {t('{aircraft} aircraft across {types} types', { aircraft: num(a.fleet_size), types: num(a.aircraft_types) })}
          </p>
          <div className="panel mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-surface-2 text-left">
                  <th className="mono px-4 py-2 text-[10px] uppercase tracking-[0.1em] text-ink-faint">{t('Type')}</th>
                  <th className="mono px-4 py-2 text-right text-[10px] uppercase tracking-[0.1em] text-ink-faint">{t('Count')}</th>
                </tr>
              </thead>
              <tbody>
                {fleetPage.slice.map((f) => (
                  <tr key={f.aircraft_model} className="border-t border-edge-soft">
                    <td className="px-4 py-2 text-ink">{f.aircraft_model}</td>
                    <td className="mono px-4 py-2 text-right text-ink-dim">{f.aircraft_count}</td>
                  </tr>
                ))}
                {fleet.length === 0 && (
                  <tr><td className="px-4 py-6 text-ink-faint" colSpan={2}>{t('No fleet recorded.')}</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <Pager paged={fleetPage} label="types" />
        </div>

        <div>
          <h2 className="display text-2xl">{t('Busiest routes')}</h2>
          <p className="mt-1 text-ink-faint">{t('By departures a week, both directions counted together')}</p>
          <div className="panel mt-4 max-h-[520px] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0">
                <tr className="bg-surface-2 text-left">
                  <th className="mono px-4 py-2 text-[10px] uppercase tracking-[0.1em] text-ink-faint">{t('Route')}</th>
                  <th className="mono px-4 py-2 text-right text-[10px] uppercase tracking-[0.1em] text-ink-faint">{t('Weekly')}</th>
                  <th className="mono px-4 py-2 text-right text-[10px] uppercase tracking-[0.1em] text-ink-faint">{t('Block')}</th>
                  <th className="mono px-4 py-2 text-right text-[10px] uppercase tracking-[0.1em] text-ink-faint">{t('From')}</th>
                </tr>
              </thead>
              <tbody>
                {routePage.slice.map((r) => {
                  // Both ways is the normal case, and the arrow says so. A pair
                  // flown one way only is drawn in the direction it is flown.
                  const oneWay = r.directions === 1
                  const from = oneWay && r.sole_origin === r.airport_b ? r.airport_b : r.airport_a
                  const to = from === r.airport_a ? r.airport_b : r.airport_a
                  return (
                  <tr key={`${r.airport_a}-${r.airport_b}`} className="border-t border-edge-soft">
                    <td className="mono px-4 py-2 text-ink">
                      <Link to={`/airports/${from}`} className="hover:text-cyan">{from}</Link>
                      <span className="text-ink-faint" title={oneWay ? t('One way only') : t('Both directions')}>
                        {oneWay ? ' → ' : ' ⇄ '}
                      </span>
                      <Link to={`/airports/${to}`} className="hover:text-cyan">{to}</Link>
                    </td>
                    <td className="mono px-4 py-2 text-right text-ink-dim">{r.departures_per_week}</td>
                    <td className="mono px-4 py-2 text-right text-ink-dim">{duration(r.fastest_minutes)}</td>
                    <td className="mono px-4 py-2 text-right text-ink-dim">{usd(r.cheapest_economy_usd)}</td>
                  </tr>
                  )
                })}
                {routes.length === 0 && (
                  <tr><td className="px-4 py-6 text-ink-faint" colSpan={4}>{t('No routes filed.')}</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <Pager paged={routePage} label="routes" />
          {idleRoutes.length > 0 && (
            <div id="not-flying" className="mt-5 scroll-mt-24">
              <h3 className="mono text-[11px] uppercase tracking-[0.12em] text-ink-faint">
                {t('Not flying')} · {idleRoutes.length}
              </h3>
              <p className="mt-1 text-[13px] text-ink-faint">
                {t('Routes {airline} holds in the game with nothing scheduled to sell: opened with no flights yet, or flights with no aircraft assigned.', { airline: a?.airline_name ?? a.carrier_code })}
              </p>
              <div className="mono mt-3 flex flex-wrap gap-1.5 text-[11px]">
                {idleRoutes.map((r) => (
                  <span
                    key={`${r.airport_a}-${r.airport_b}`}
                    className="border border-edge px-2 py-0.5 text-ink-dim"
                    title={r.reason === 'no_flights' ? t('Opened, no flights yet') : t('Flights with no aircraft assigned')}
                  >
                    {r.airport_a} ⇄ {r.airport_b}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      <section ref={timetableRef} className="mx-auto max-w-[1180px] px-5 pb-16">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="display text-2xl">{t('Timetable')}</h2>
          <div className="mono flex flex-wrap items-center gap-2 text-[11px]">
            {ttRoute ? (
              <button
                onClick={() => setTtRoute(null)}
                className="border border-[color:var(--color-accent)] px-2.5 py-1 uppercase tracking-[0.12em] text-ink hover:bg-surface-2"
              >
                {ttRoute.a} ⇄ {ttRoute.b} ×
              </button>
            ) : (
              ttAirport && (
                <button
                  onClick={() => setTtAirport('')}
                  className="border border-edge px-2.5 py-1 uppercase tracking-[0.12em] text-ink-faint hover:text-ink"
                >
                  {ttAirport} ×
                </button>
              )
            )}
            <span className="text-ink-faint">
              {timetable ? t('{n} services', { n: num(shown.length) }) : ''}
            </span>
          </div>
        </div>
        <p className="mt-1 text-ink-faint">
          {ttRoute
            ? t('Every service between {a} and {b}, both directions.', { a: ttRoute.a, b: ttRoute.b })
            : ttAirport
              ? t('Every departure from {airport}. Times are local to it.', { airport: ttAirport })
              : t('Departure times are local to the departure airport.')}
        </p>

        {/* Saying "1,000 services" when there are 2,790 is worse than saying
            nothing; the way out is to pick an airport, so the notice says so. */}
        {ttCapped && (
          <p className="mono mt-3 border-l-2 border-l-[color:var(--color-warn)] bg-surface px-4 py-3 text-[12px] text-ink-dim">
            {t('Showing the first 1,000 services, because the server will not return more in one request. Click an airport on the map, or pick a route, for a complete list.')}
          </p>
        )}

        {timetable === null ? (
          <Loading />
        ) : shown.length === 0 ? (
          <p className="panel mt-4 p-8 text-center text-ink-dim">
            {ttRoute
              ? t('No scheduled services between {a} and {b}.', { a: ttRoute.a, b: ttRoute.b })
              : ttAirport
                ? t('No scheduled services from {airport}.', { airport: ttAirport })
                : t('No scheduled services.')}
          </p>
        ) : (
          <div className="panel mt-4 max-h-[560px] overflow-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="sticky top-0">
                <tr className="bg-surface-2 text-left">
                  {['Flight', 'Route', 'Departs', 'Arrives', 'Duration', 'Days', 'Aircraft', 'From'].map((h) => (
                    <th key={h} className="mono px-3 py-2 text-[10px] uppercase tracking-[0.1em] text-ink-faint">
                      {t(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {timetablePage.slice.map((row, i) => (
                  <tr key={row.flight_designator + i} className="border-t border-edge-soft">
                    <td className="mono px-3 py-2 text-cyan">{row.flight_designator}</td>
                    <td className="mono px-3 py-2 text-ink">
                      {row.origin_iata} → {row.destination_iata}
                    </td>
                    <td className="mono px-3 py-2 text-ink-dim">{row.departure_time.slice(0, 5)}</td>
                    <td className="mono px-3 py-2 text-ink-dim">
                      {row.arrival_time.slice(0, 5)}
                      {row.arrival_days_after > 0 && (
                        <sup className="ml-0.5 text-cyan">+{row.arrival_days_after}</sup>
                      )}
                    </td>
                    <td className="mono px-3 py-2 text-ink-dim">{duration(row.duration_minutes)}</td>
                    <td className="mono px-3 py-2">
                      <span className="inline-flex gap-0.5">
                        {DAYS.map((d, di) => (
                          <span
                            // The labels are not unique -- Tuesday and
                            // Thursday are both "T", Saturday and Sunday both
                            // "S" -- so the day's position is the identity.
                            key={di}
                            title={d}
                            className="inline-block w-[15px] text-center text-[10px]"
                            style={{
                              color: row.days.includes(di) ? accent : 'var(--color-ink-faint)',
                              opacity: row.days.includes(di) ? 1 : 0.3,
                            }}
                          >
                            {d}
                          </span>
                        ))}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-[12px] text-ink-faint">{row.aircraft_model ?? '–'}</td>
                    <td className="mono px-3 py-2 text-right text-ink-dim">{usd(row.economy_price)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager paged={timetablePage} label="flights" />
          </div>
        )}
      </section>
    </div>
  )
}
