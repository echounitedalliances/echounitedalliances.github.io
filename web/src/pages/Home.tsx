import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import Advisory from '../components/Advisory'
import IncidentNotice from '../components/IncidentNotice'
import DepartureBoard from '../components/DepartureBoard'
import { AirlineCard, NotConfigured } from '../components/ui'
import DivisionTile, { ComingSoonTile } from '../components/DivisionTile'
import RouteCanvas from '../components/home/RouteCanvas'
import AirlineOfTheWeek from '../components/home/AirlineOfTheWeek'
import GameIntro from '../components/GameIntro'
import { useMemberLanding } from '../components/Audience'
import { isConfigured, supabase } from '../lib/supabase'
import type { Airline, Arc, Division } from '../lib/types'
import { accentOf, capitalise, num, spell } from '../lib/format'
import { useAirportCount, useCarrierCount, useDivisionCount } from '../lib/carriers'
import { useOnlineCount } from '../lib/discordWidget'
import { SITE, UPCOMING_DIVISION, discordConfigured } from '../lib/site'
import { SLOGAN, STORY } from '../lib/alliance'
import { CountUp, Marquee, Reveal } from '../lib/motion'
import { emph, rich, useT } from '../lib/i18n'
import '../home.css'

/**
 * The front page, rebuilt for the facelift of October 2026 (direction A).
 *
 * It is written for the player deciding which alliance to join, because that
 * is who the page has to win over: what they get (the market first), who
 * they would be joining, and how to apply. Travellers get the search and the
 * live board further down, and members have their own tab.
 *
 * Black and white throughout. The only colour is the divisions' own, where a
 * division is named or drawn.
 */

/**
 * Six carriers from anywhere in the alliance, different on every visit:
 * six random places in the directory's own order, fetched one row each.
 */
async function spotlightPicks(total: number): Promise<Airline[]> {
  const n = Math.max(total, 1)
  const offsets = new Set<number>()
  while (offsets.size < Math.min(6, n)) offsets.add(Math.floor(Math.random() * n))
  const rows = await Promise.all(
    [...offsets].map((p_offset) =>
      supabase.rpc('search_airlines', { p_limit: 1, p_offset }).then(({ data }) =>
        ((data as Airline[]) ?? [])[0],
      ),
    ),
  )
  return rows.filter((a): a is Airline => Boolean(a))
}

/** In-page links: HashRouter owns the hash, so these scroll rather than navigate. */
function scrollToId(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

const BENEFITS: { title: string; body: string }[] = [
  {
    title: 'A big, friendly crowd',
    body: 'The largest alliance group in the game, active on Discord in every timezone. Someone is always around to answer a question.',
  },
  {
    title: 'Beginners welcome',
    body: 'Eight in ten of our members joined in their first days of playing. Leaders and veterans share what works, and members’ growth has quadrupled after joining.',
  },
  {
    title: 'Your airline, on the map',
    body: 'Every member carrier gets its own page here, with its routes, fleet and timetable drawn into the alliance network for everyone to see.',
  },
  {
    title: 'Free-for-all sales',
    body: 'Members sell aircraft to each other in the open. No queue, no seniority: say what you will use it for and it is yours.',
  },
  {
    title: 'Airline of the Week',
    body: 'One member carrier in front of the whole group every week, plus challenges with prizes worth flying for.',
  },
  {
    title: 'A division that fits',
    body: 'Each division has its own leaders. Kyra is the main division; Elysium is for players who want realism.',
  },
]

export default function Home() {
  const [divisions, setDivisions] = useState<Division[]>([])
  const [arcs, setArcs] = useState<Arc[]>([])
  const [spotlight, setSpotlight] = useState<Airline[]>([])
  const carrierCount = useCarrierCount()
  const divisionCount = useDivisionCount()
  const airportCount = useAirportCount()
  const online = useOnlineCount()
  const t = useT()
  useMemberLanding()

  useEffect(() => {
    if (!isConfigured) return
    void (async () => {
      const [d, a, s] = await Promise.all([
        supabase.from('v_division_summary').select('*').order('sort_order'),
        // Each division's busiest pairs first, so every division is drawn.
        supabase
          .from('mv_network_arcs')
          .select('*')
          .order('featured', { ascending: false })
          .order('weekly_departures', { ascending: false })
          .limit(900),
        spotlightPicks(carrierCount),
      ])
      setDivisions((d.data as Division[]) ?? [])
      setArcs((a.data as Arc[]) ?? [])
      setSpotlight(s)
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const totals = divisions.reduce(
    (acc, d) => ({
      carriers: acc.carriers + Number(d.carriers),
      aircraft: acc.aircraft + Number(d.aircraft),
      routes: acc.routes + Number(d.routes),
    }),
    { carriers: 0, aircraft: 0, routes: 0 },
  )
  // Live figures; the shared count until the divisions land, so the headline
  // never reads "0 airlines" on first paint.
  const carriers = totals.carriers || carrierCount
  const nDiv = divisions.length || divisionCount

  if (!isConfigured) return <NotConfigured />

  const [sloganLead, sloganWord] = (() => {
    const i = SLOGAN.lastIndexOf(' ')
    return [SLOGAN.slice(0, i), SLOGAN.slice(i + 1)]
  })()

  return (
    <div className="home">
      {/* Renders nothing unless something is actually disrupting travel. */}
      <Advisory />
      {/* An accident a member airline reported in the last day, once. */}
      <IncidentNotice />

      {/* ---------- the opening screen ---------- */}
      <section className="home-hero" aria-label="Echo United Alliances">
        <RouteCanvas arcs={arcs} mode="hero" className="home-hero-canvas" />
        <div className="home-wrap home-hero-inner">
          <p className="eyebrow hero-in" style={{ animationDelay: '150ms' }}>
            Echo United Alliances · The Airline Simulator
          </p>
          <h1 className="display home-hero-title">
            <span className="line"><span className="hero-in" style={{ animationDelay: '250ms' }}>{sloganLead}</span></span>
            <span className="line"><span className="serif hero-in" style={{ animationDelay: '420ms' }}>{sloganWord}</span></span>
          </h1>
          <div className="home-hero-foot hero-in" style={{ animationDelay: '650ms' }}>
            <p>
              <strong>{t('The largest alliance group in The Airline Simulator.')}</strong>{' '}
              {t('{airlines} airlines in {divisions} divisions, from first-week beginners to the game’s biggest fleets. There’s room for yours.', {
                airlines: num(carriers),
                divisions: spell(nDiv),
              })}
            </p>
            <div className="home-cta">
              <a
                href={discordConfigured ? SITE.discordInvite : undefined}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-primary btn-lg"
              >
                {t('Join EUA')} ↗
              </a>
              <button type="button" className="btn btn-ghost btn-lg" onClick={() => scrollToId('why')}>
                {t('Why EUA')}
              </button>
            </div>
          </div>
        </div>
        <button type="button" className="home-scroll" onClick={() => scrollToId('why')} aria-label={t('Scroll to why EUA')}>
          <span />
        </button>
      </section>

      {/* ---------- the sliding bands ---------- */}
      <div className="home-bands">
        <Marquee speed={0.4}>
          <span>{t('{n} airlines', { n: num(carriers) })}</span><i>{t('and')}</i>
          <span>{t('{n} divisions', { n: spell(nDiv) })}</span><i>{t('and')}</i>
          <span>{t('{n} aircraft', { n: num(totals.aircraft) })}</span><i>{t('and')}</i>
          <span>{t('{n} routes', { n: num(totals.routes) })}</span><i>{t('and')}</i>
        </Marquee>
        <Marquee speed={0.3} reverse className="outline">
          <span>{t('All levels welcome')}</span><i>·</i>
          <span>{t('One network')}</span><i>·</i>
          <span>{t('Every timezone')}</span><i>·</i>
          <span>{SLOGAN}</span><i>·</i>
        </Marquee>
      </div>

      {/* ---------- the game, for anyone who has never played it ---------- */}
      <div className="home-section">
        <div className="home-wrap">
          <GameIntro />
        </div>
      </div>

      {/* ---------- the headline benefit ---------- */}
      <section className="home-offer" id="why">
        <div className="home-wrap">
          <Reveal>
            <p className="eyebrow">{t('The headline benefit')}</p>
            <h2 className="display home-h2">{emph(t('New aircraft, *well* below list'))}</h2>
          </Reveal>
          <div className="home-offer-figure">
            <Reveal className="home-offer-big">
              <CountUp to={50} duration={900} />–<CountUp to={90} duration={1300} />%
            </Reveal>
            <Reveal delay={150} className="home-offer-copy">
              <p>
                <b>{t('of the original price.')}</b>{' '}
                {t('Name the models you want and what you’ll pay. A veteran member fills the order, and the market is strictly watched, so your order can’t be taken by someone else.')}
              </p>
              <p className="home-offer-note">
                {rich(t('Members order through {market}, signed in with Discord.'), {
                  market: <Link to="/members">Echo Market</Link>,
                })}
              </p>
            </Reveal>
          </div>
        </div>
      </section>

      {/* ---------- everything around it ---------- */}
      <section className="home-section" aria-labelledby="stay">
        <div className="home-wrap">
          <Reveal>
            <p className="eyebrow text-ink-faint">{t('And everything around it')}</p>
            <h2 className="display home-h2" id="stay">
              {emph(t('Why players *stay*'))}
            </h2>
          </Reveal>
          <div className="home-rows">
            {BENEFITS.map((b, i) => (
              <Reveal key={b.title} delay={i * 60} className="home-row">
                <h3 className="display">{t(b.title)}</h3>
                <p>{t(b.body)}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ---------- airline of the week ---------- */}
      <AirlineOfTheWeek />

      {/* ---------- the community in numbers ---------- */}
      <section className="home-section" aria-labelledby="growth">
        <div className="home-wrap">
          <Reveal>
            <p className="eyebrow text-ink-faint">{t('Since {date}', { date: t(STORY.founded) })}</p>
            <h2 className="display home-h2" id="growth">
              {emph(t('From {founders} founders *to* {airlines}', {
                founders: spell(STORY.foundingMembers),
                airlines: num(carriers),
              }))}
            </h2>
          </Reveal>
          <div className="home-figures">
            {[
              [t('Member airlines'), carriers],
              [t('Aircraft'), totals.aircraft],
              [t('Routes'), totals.routes],
              [t('Airports'), airportCount],
            ].map(([label, v], i) => (
              <Reveal key={label as string} delay={i * 80} className="home-fig">
                <b>{(v as number) > 0 ? <CountUp to={v as number} /> : '–'}</b>
                <span className="eyebrow text-ink-faint">{label}</span>
              </Reveal>
            ))}
          </div>
          <div className="home-story">
            <Reveal>
              <p>
                {t('EUA began as {count} founders under the name {name}. It has grown into {divisions} divisions, and every one of those airlines is a player who chose to fly with us.', {
                  count: spell(STORY.foundingMembers),
                  name: STORY.foundedAs,
                  divisions: spell(nDiv),
                })}
                {online != null && <> {t('Right now, {n} of them are online on Discord.', { n: num(online) })}</>}{' '}
                {t('Invite your friends, so they can make it home too.')}
              </p>
            </Reveal>
            <Reveal delay={120}>
              <blockquote className="serif">“{t(STORY.closing)}”</blockquote>
            </Reveal>
          </div>
        </div>
      </section>

      {/* ---------- the divisions ---------- */}
      <section className="home-section pt-0" aria-labelledby="divs">
        <div className="home-wrap">
          <Reveal className="home-head-row">
            <div>
              <p className="eyebrow text-ink-faint">{capitalise(t('{n} divisions', { n: spell(nDiv) }))}</p>
              <h2 className="display home-h2" id="divs">
                {emph(t('Pick your *colours*'))}
              </h2>
            </div>
            <Link to="/divisions" className="btn btn-ghost">{t('All divisions')} →</Link>
          </Reveal>
          <div className="div-grid">
            {divisions.map((d) => (
              <DivisionTile key={d.division_code} d={d} />
            ))}
            {UPCOMING_DIVISION && <ComingSoonTile color={UPCOMING_DIVISION.color} />}
          </div>
        </div>
      </section>

      {/* ---------- the network ---------- */}
      <section className="home-section pt-0" aria-labelledby="net">
        <div className="home-wrap">
          <Reveal className="home-head-row">
            <div>
              <p className="eyebrow text-ink-faint">{t('The network')}</p>
              <h2 className="display home-h2" id="net">
                {emph(t('{n} airports. *One* map.', { n: num(airportCount) }))}
              </h2>
            </div>
            <Link to="/network" className="btn btn-ghost">{t('Explore the network')} →</Link>
          </Reveal>
          <Link to="/network" className="home-map" aria-label={t('Explore the network')}>
            <RouteCanvas
              arcs={arcs}
              mode="network"
              className="home-map-canvas"
              label={t("Echo's busiest routes on a world map, coloured by division")}
            />
          </Link>
          <div className="home-legend">
            {divisions.map((d) => (
              <span key={d.division_code} style={{ ['--c' as string]: accentOf(d) }}>
                <i />
                {d.division_name}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* ---------- carriers ---------- */}
      <section className="home-section pt-0" aria-labelledby="carriers">
        <div className="home-wrap">
          <Reveal className="home-head-row">
            <div>
              <p className="eyebrow text-ink-faint">{t('Different on every visit')}</p>
              <h2 className="display home-h2" id="carriers">
                {emph(t('Carriers in the *alliance*'))}
              </h2>
            </div>
            <Link to="/airlines" className="btn btn-ghost">{t('All {n}', { n: num(carriers) })} →</Link>
          </Reveal>
          <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {spotlight.map((a, i) => (
              <Reveal key={a.uid} delay={i * 60}>
                <AirlineCard a={a} />
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ---------- join ---------- */}
      <section className="home-join" id="join">
        <div className="home-wrap">
          <Reveal>
            <p className="eyebrow">{t('Join Echo United Alliances')}</p>
            <h2 className="display home-h2">{emph(t('Two applications. *One* alliance.'))}</h2>
            <p className="home-join-lede">{t(SITE.joinRequirement)}</p>
          </Reveal>
          <ol className="home-steps">
            {SITE.joinSteps.map((s, i) => (
              <Reveal as="li" key={s.title} delay={i * 100}>
                <b className="display">{i + 1}</b>
                <h3>{t(s.title)}</h3>
                <p>{t(s.body)}</p>
              </Reveal>
            ))}
          </ol>
          <div className="home-join-cta">
            {discordConfigured && (
              <a href={SITE.discordInvite} target="_blank" rel="noopener noreferrer" className="btn btn-lg btn-dark">
                {t('Join on Discord')} ↗
              </a>
            )}
            <Link to="/members" className="btn btn-lg btn-dark-ghost">
              {t('Already a member? Members’ area')}
            </Link>
            {online != null && (
              <span className="home-online">
                <i /> {t('{n} online now', { n: num(online) })}
              </span>
            )}
          </div>
        </div>
      </section>

      {/* ---------- the live board ---------- */}
      <section className="home-section" id="fly" aria-labelledby="fly-h">
        <div className="home-wrap">
          <Reveal>
            <p className="eyebrow text-ink-faint">{t('Live from the schedule')}</p>
            <h2 className="display home-h2" id="fly-h">
              {emph(t('The whole alliance, *departing*'))}
            </h2>
            <p className="mt-4 max-w-[60ch] text-ink-dim">
              {t('What leaves next from any airport the alliance serves, across all {n} member carriers, in your own time zone.', { n: num(carriers) })}
            </p>
          </Reveal>
          <div className="mt-10">
            <DepartureBoard />
          </div>
        </div>
      </section>

      <div className="home-sign" aria-hidden="true">
        <span>Echo</span> <span className="serif">United Alliances</span>
      </div>
    </div>
  )
}
