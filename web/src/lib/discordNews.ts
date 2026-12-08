/**
 * Stories from #airlines-news on the EUA Discord, from 8 December 2026.
 *
 * A job reads the channel every ten minutes, puts multi-part posts back
 * together, drops chatter and anything under 150 characters, and stores the
 * rest in news_stories (database/scripts/discord_news.mjs). This reads them
 * in the same shape as VAFeed's, so the News page shows one feed.
 *
 * Who posted is stored but deliberately not readable here: there is no byline.
 */
import { supabase, isConfigured } from './supabase'
import { divisionPath } from './alliance'
import type { Article } from './news'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const printDate = (t: number) => {
  const d = new Date(t)
  return `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}

type StoryRow = {
  story_id: string
  posted_at: string
  headline: string
  body: string
  summary: string
  category: string
  airline_named: string | null
  airline_uid: string | null
  images: string[]
  follow_up_of: string | null
  is_incident: boolean
  incident_note: string | null
  hidden: boolean
}

const COLUMNS =
  'story_id, posted_at, headline, body, summary, category, airline_named, airline_uid, images, follow_up_of, is_incident, incident_note, hidden'

/** Our airlines the stories name, for a link to each one's page. */
async function airlineLinks(uids: string[]) {
  const map = new Map<string, { name: string; href: string }>()
  if (!uids.length) return map
  const { data } = await supabase
    .from('mv_airline_directory')
    .select('uid, airline_name, division_code, airline_slug')
    .in('uid', uids)
  for (const a of (data as { uid: string; airline_name: string; division_code: string; airline_slug: string }[]) ?? [])
    map.set(a.uid, { name: a.airline_name, href: divisionPath(a.division_code, a.airline_slug) })
  return map
}

function toArticle(r: StoryRow, links: Map<string, { name: string; href: string }>): Article {
  const time = Date.parse(r.posted_at)
  return {
    id: `discord-${r.story_id}`,
    storyId: r.story_id,
    source: 'discord',
    title: r.headline,
    category: r.category,
    date: printDate(time),
    time,
    summary: r.summary,
    html: '',
    body: r.body,
    emoji: '📰',
    imageUrl: r.images[0] ?? null,
    images: r.images,
    featured: false,
    followUpOf: r.follow_up_of ? `discord-${r.follow_up_of}` : null,
    airline: r.airline_uid ? links.get(r.airline_uid) ?? null : null,
    airlineNamed: r.airline_named,
    hidden: r.hidden,
  }
}

export async function loadDiscordStories(): Promise<Article[]> {
  if (!isConfigured) return []
  const { data, error } = await supabase
    .from('news_stories')
    .select(COLUMNS)
    .order('posted_at', { ascending: false })
    .limit(200)
  if (error) throw new Error(error.message)
  const rows = (data as StoryRow[]) ?? []
  const links = await airlineLinks([...new Set(rows.map((r) => r.airline_uid).filter((u): u is string => !!u))])
  return rows.map((r) => toArticle(r, links))
}

/** Hide a story from the site, or bring it back. The database checks it is an admin. */
export async function setStoryHidden(storyId: string, hidden: boolean) {
  const { error } = await supabase.rpc('admin_set_news_hidden', { p_story: storyId, p_hidden: hidden })
  if (error) throw new Error(error.message)
}

/**
 * A reader's own choices about incident reports, kept on their browser:
 * which incident they closed, and whether they want them at all.
 * (The pop-up before the top-strip bar used another key; a fresh one means
 * closing that pop-up does not hide the bar.)
 */
const HIDDEN_ONE = 'eua-incident-closed'
const ALL_OFF = 'eua-incidents-off'
const EVENT = 'eua-incidents-changed'

function read(k: string) {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}
function write(k: string, v: string | null) {
  try {
    if (v === null) localStorage.removeItem(k)
    else localStorage.setItem(k, v)
  } catch {
    /* not remembered */
  }
  window.dispatchEvent(new Event(EVENT))
}

export const incidentsOff = () => read(ALL_OFF) === '1'
export const setIncidentsOff = (off: boolean) => write(ALL_OFF, off ? '1' : null)
export const incidentClosed = (id: string) => read(HIDDEN_ONE) === id
export const closeIncident = (id: string) => write(HIDDEN_ONE, id)
export const INCIDENTS_CHANGED = EVENT

export type Incident = { storyId: string; headline: string; note: string; airline: string | null; time: number }

/**
 * An accident reported in the last day, newest first, for the homepage
 * notice. Its line never carries casualty figures: the job strips them.
 */
export async function latestIncident(): Promise<Incident | null> {
  if (!isConfigured) return null
  const since = new Date(Date.now() - 24 * 3600e3).toISOString()
  const { data } = await supabase
    .from('news_stories')
    .select('story_id, headline, incident_note, airline_named, posted_at')
    .eq('is_incident', true)
    .eq('hidden', false)
    .gte('posted_at', since)
    .order('posted_at', { ascending: false })
    .limit(1)
  const r = (data as { story_id: string; headline: string; incident_note: string | null; airline_named: string | null; posted_at: string }[] | null)?.[0]
  if (!r) return null
  return {
    storyId: r.story_id,
    headline: r.headline,
    note: r.incident_note ?? r.headline,
    airline: r.airline_named,
    time: Date.parse(r.posted_at),
  }
}
