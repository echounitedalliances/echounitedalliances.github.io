import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { isConfigured, supabase } from '../lib/supabase'
import type { Airline } from '../lib/types'
import type { ProfileFacts } from '../lib/profile'
import { AIRLINE_WRAPPED_ON, WRAPPED_ON } from '../lib/seasonal'
import { aotwNumber, WRAPPED_YEAR } from '../lib/wrapped'
import { useCarrierCount } from '../lib/carriers'
import { accentOf, duration, num } from '../lib/format'
import { rich, useT } from '../lib/i18n'
import { useAuth } from '../lib/auth'

/**
 * An airline's own 2026 Wrapped, on its page (AIRLINE_WRAPPED_2026 in
 * lib/site.ts).
 *
 * The database keeps only this week's data, so this is the airline as it
 * ends the year: its size, where it ranks in the alliance, its longest and
 * busiest routes (airline_profile_facts, the same figures its generated
 * description is written from), and whether it was an Airline of the Week.
 *
 * Only the airline's own people see it: a signed-in account holding an
 * approved claim on this airline (my_airline_claims()). Everyone else sees
 * the page without it. The figures in it are public anyway; the gate is
 * about whose card it is, not about hiding data.
 */
type Ranks = { fleet: number; routes: number; destinations: number; division: number }

export default function AirlineWrapped({ a, weeklyDepartures }: { a: Airline; weeklyDepartures: number }) {
  const t = useT()
  const total = useCarrierCount()
  const [facts, setFacts] = useState<ProfileFacts | null>(null)
  const [ranks, setRanks] = useState<Ranks | null>(null)
  const [shared, setShared] = useState<'idle' | 'copied'>('idle')
  const { session } = useAuth()
  const [holder, setHolder] = useState(false)

  // Does the signed-in account hold an approved claim on this airline?
  useEffect(() => {
    setHolder(false)
    if (!AIRLINE_WRAPPED_ON || !isConfigured || !session) return
    let dead = false
    void supabase.rpc('my_airline_claims').then(({ data }) => {
      if (dead) return
      const rows = (data as { status: string; airline_uid: string }[] | null) ?? []
      setHolder(rows.some((c) => c.status === 'approved' && c.airline_uid === a.uid))
    })
    return () => {
      dead = true
    }
  }, [a.uid, session?.user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!AIRLINE_WRAPPED_ON || !isConfigured || !holder) return
    let dead = false
    setFacts(null)
    setRanks(null)
    // Rank = how many airlines are bigger, plus one: a HEAD count each, so
    // only the number crosses the wire.
    const above = (col: 'fleet_size' | 'routes' | 'destinations', value: number, division?: string) => {
      let q = supabase.from('mv_airline_directory').select('uid', { count: 'exact', head: true }).gt(col, value)
      if (division) q = q.eq('division_code', division)
      return q
    }
    void Promise.all([
      supabase.rpc('airline_profile_facts', { p_uid: a.uid }),
      above('fleet_size', a.fleet_size),
      above('routes', a.routes),
      above('destinations', a.destinations),
      above('fleet_size', a.fleet_size, a.division_code),
    ]).then(([f, fl, ro, de, dv]) => {
      if (dead) return
      setFacts((f.data as ProfileFacts | null) ?? null)
      if ([fl, ro, de, dv].every((r) => r.count != null))
        setRanks({
          fleet: (fl.count ?? 0) + 1,
          routes: (ro.count ?? 0) + 1,
          destinations: (de.count ?? 0) + 1,
          division: (dv.count ?? 0) + 1,
        })
    })
    return () => {
      dead = true
    }
  }, [holder, a.uid, a.fleet_size, a.routes, a.destinations, a.division_code])

  // A shared link ends in #wrapped; the card arrives after the page, so the
  // browser's own jump to it has already been and gone.
  useEffect(() => {
    if (!holder || window.location.hash !== '#wrapped') return
    const id = window.setTimeout(() => document.getElementById('wrapped')?.scrollIntoView({ block: 'start' }), 700)
    return () => window.clearTimeout(id)
  }, [holder, a.uid])

  if (!AIRLINE_WRAPPED_ON || !holder) return null

  const accent = accentOf(a)
  const name = a.airline_name ?? a.carrier_code
  const pick = aotwNumber(a.division_code, a.airline_slug)
  const topShare = ranks && total ? Math.max(1, Math.ceil((ranks.fleet / total) * 100)) : null

  const share = async () => {
    const url = `${window.location.origin}${window.location.pathname}#wrapped`
    const title = t('{airline}: {year} Wrapped', { airline: name, year: WRAPPED_YEAR })
    try {
      if (navigator.share) {
        await navigator.share({ title, url })
        return
      }
      await navigator.clipboard.writeText(url)
      setShared('copied')
      window.setTimeout(() => setShared('idle'), 2500)
    } catch {
      /* dismissed, or no clipboard */
    }
  }

  const tile = (label: string, value: React.ReactNode, note?: React.ReactNode) => (
    <div className="airline-wrapped-tile">
      <div className="eyebrow text-ink-faint">{label}</div>
      <div className="mt-1.5 text-xl leading-snug text-ink">{value}</div>
      {note && <div className="mono mt-1 text-[11px] text-ink-faint">{note}</div>}
    </div>
  )
  const rankNote = (n: number | undefined) => (n ? t('No. {n} of {total} in Echo', { n: num(n), total: num(total) }) : null)

  return (
    <section id="wrapped" className="mx-auto max-w-[1180px] scroll-mt-24 px-4 pt-10 sm:px-5">
      <div
        className="airline-wrapped panel relative overflow-hidden p-5 sm:p-8"
        style={{ ['--wrapped-accent' as string]: accent }}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="eyebrow" style={{ color: accent }}>{t('{year} Wrapped', { year: WRAPPED_YEAR })}</p>
            <h2 className="display mt-2 text-[clamp(26px,3.6vw,40px)]">
              {rich(t('{airline} {wrapped}'), { airline: name, wrapped: <span className="serif">{t('Wrapped')}</span> })}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => void share()}
            className="mono border border-edge px-4 py-2 text-[11px] uppercase tracking-[0.14em] text-ink hover:border-ink-faint"
          >
            {shared === 'copied' ? t('Link copied') : t('Share')}
          </button>
        </div>

        {(pick || (topShare != null && topShare <= 10) || ranks?.division === 1) && (
          <div className="mt-5 flex flex-wrap gap-2">
            {pick && (
              <span className="airline-wrapped-badge">★ {t('Airline of the Week #{n}', { n: pick })}</span>
            )}
            {ranks?.division === 1 && (
              <span className="airline-wrapped-badge">{t('Biggest fleet in {division}', { division: a.division_name })}</span>
            )}
            {topShare != null && topShare <= 10 && (
              <span className="airline-wrapped-badge">{t('Top {n}% of Echo by fleet', { n: topShare })}</span>
            )}
          </div>
        )}

        <div className="mt-7 grid grid-cols-1 gap-px overflow-hidden border border-edge-soft bg-[color:var(--color-edge-soft)] sm:grid-cols-2 lg:grid-cols-4">
          {tile(t('Fleet'), t('{n} aircraft', { n: num(a.fleet_size) }), rankNote(ranks?.fleet))}
          {tile(t('Network'), t('{n} routes', { n: num(a.routes) }), rankNote(ranks?.routes))}
          {tile(
            t('Reach'),
            t('{n} destinations', { n: num(a.destinations) }),
            facts ? t('in {n} countries', { n: num(facts.countries) }) : rankNote(ranks?.destinations),
          )}
          {tile(t('Every week'), t('{n} departures', { n: num(weeklyDepartures) }))}
          {tile(
            t('Signature aircraft'),
            facts?.main_aircraft ?? a.most_common_aircraft ?? '—',
            facts && facts.widebodies > 0 ? t('{n} widebodies in the fleet', { n: num(facts.widebodies) }) : null,
          )}
          {tile(
            t('Longest route'),
            facts?.longest ? (
              <span className="mono">{facts.longest.from} → {facts.longest.to}</span>
            ) : (
              '—'
            ),
            facts?.longest ? duration(facts.longest.minutes) : null,
          )}
          {tile(
            t('Busiest route'),
            facts?.busiest ? (
              <span className="mono">{facts.busiest.from} ⇄ {facts.busiest.to}</span>
            ) : (
              '—'
            ),
            facts?.busiest ? t('{n}/wk', { n: num(facts.busiest.weekly) }) : null,
          )}
          {tile(
            t('Hubs'),
            a.hubs && a.hubs.length ? <span className="mono">{a.hubs.slice(0, 4).join(' · ')}</span> : '—',
            ranks ? t('No. {n} in {division} by fleet', { n: num(ranks.division), division: a.division_name }) : null,
          )}
        </div>

        {WRAPPED_ON && (
          <Link to="/wrapped" className="mono mt-5 inline-block text-[11px] uppercase tracking-[0.14em] text-ink-dim hover:text-ink">
            {t('See Echo {year} Wrapped', { year: WRAPPED_YEAR })} →
          </Link>
        )}
      </div>
    </section>
  )
}
