#!/usr/bin/env node
/**
 * #airlines-news on the EUA Discord -> stories on the News page.
 *
 * Run every ten minutes by .github/workflows/discord-news.yml. One pass:
 *
 *   1. Read the channel's latest 100 messages with the Echo Market bot (the
 *      market's own bot, reused: it only READS here). Messages from before
 *      the first run are ignored -- the feature starts when it is switched on.
 *   2. Remember every message in news_messages, so a post sent in several
 *      parts can be reassembled, and an edit can update its story.
 *   3. Put each author's messages back together. Every author has their own
 *      ten-minute window: a message joins their open post if it arrives within
 *      ten minutes of their previous one, whoever else talked in between. A
 *      reply to somebody else's message starts a new post.
 *   4. Once a post's window has closed: drop it under 150 characters of text,
 *      ask a small model whether it is news or chatter, and give it a
 *      headline (the author's own when they wrote one), a category, the
 *      airline it is about and, for accidents, one line for the homepage.
 *   5. Publish: the author's words, lightly cleaned; pictures copied into
 *      Storage, because Discord's picture links expire within a day.
 *
 * The model is Gemini's free tier through its OpenAI-compatible endpoint,
 * the same way the market's FFA listings use it. When it is unavailable the
 * job carries on by rule: every post long enough is published, headlined
 * from its first line.
 *
 * Secrets come from the environment and are never printed:
 *   DISCORD_BOT_TOKEN, NEWS_AI_KEY, SUPABASE_SECRET_KEY
 *   SUPABASE_URL, NEWS_CHANNEL_ID (not secret)
 *
 * Testing without any of them:
 *   node database/scripts/discord_news.mjs --fixture <messages.json> [--now <iso>]
 * reads Discord-shaped messages from a file, keeps everything in memory, uses
 * the rule-based fallback and prints the stories it would publish.
 */

import { readFileSync } from 'node:fs'

const args = process.argv.slice(2)
const argOf = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const FIXTURE = argOf('--fixture')
const DRY = FIXTURE !== undefined || args.includes('--dry-run') || process.env.DRY_RUN === 'true'
const NOW = argOf('--now') ? new Date(argOf('--now')).getTime() : Date.now()

const env = (k) => (process.env[k] ?? '').trim()
const SUPABASE_URL = env('SUPABASE_URL').replace(/\/+$/, '')
const SECRET = env('SUPABASE_SECRET_KEY')
const BOT = env('DISCORD_BOT_TOKEN')
const AI_KEY = env('NEWS_AI_KEY')
const AI_URL = env('NEWS_AI_URL') || 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'
const AI_MODEL = env('NEWS_AI_MODEL') || 'gemini-flash-lite-latest'
const CHANNEL = env('NEWS_CHANNEL_ID') || '1485752414014541975'

const WINDOW_MS = 10 * 60 * 1000
const MIN_CHARS = 150
const MAX_IMAGE_WIDTH = 1280
const BUCKET = 'news-images'
// news-images stops growing here (72_news_storage_limits.sql): past it,
// stories publish without their pictures. Storage on the free plan is 1 GB.
const IMAGE_BUDGET = 950 * 1024 * 1024
// Raw messages are trimmed once this old; stories keep their own text.
const TRIM_DAYS = 14

export const CATEGORIES = [
  'Routes', 'Fleet', 'Cabin & service', 'Alliance', 'Partnership',
  'Milestone', 'Corporate', 'Incident', 'Announcement',
]

const log = (...a) => console.log('[news]', ...a)

/* ------------------------------------------------------------------ */
/*  Text                                                               */
/* ------------------------------------------------------------------ */

/**
 * Light clean-up only: the author's words stay as they wrote them. What goes
 * is Discord plumbing a web page cannot show -- custom emoji codes, mentions,
 * ping-everyone -- plus stray whitespace. Timestamps become dates.
 */
export function cleanText(s) {
  return String(s ?? '')
    .replace(/<a?:\w+:\d+>/g, '')
    .replace(/<@[!&]?\d+>/g, '')
    .replace(/<#\d+>/g, '')
    .replace(/<t:(\d+)(?::\w)?>/g, (_, sec) =>
      new Date(Number(sec) * 1000).toUTCString().replace(/ \d\d:\d\d:\d\d GMT$/, ''),
    )
    .replace(/@(everyone|here)\b/g, '')
    .replace(/^-#\s+/gm, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** What a reader actually reads: markdown marks and bare links removed. */
export function plain(s) {
  return String(s ?? '')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^#{1,3}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/(\*\*|__|~~|\*|_|`)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * The author's own headline, if the post opens with one: a heading line,
 * a line that is entirely bold, or a short line in capitals. It comes off
 * the body so it is not shown twice.
 */
export function ownHeadline(body) {
  const lines = body.split('\n')
  const at = lines.findIndex((l) => l.trim())
  if (at < 0) return null
  const line = lines[at].trim()
  let head = null
  const h = /^#{1,3}\s+(.+)$/.exec(line)
  const b = /^\*\*(.+)\*\*$/.exec(line) || /^__\*\*(.+)\*\*__$/.exec(line)
  if (h) head = h[1]
  else if (b && b[1].length <= 140) head = b[1]
  else {
    const p = plain(line)
    const letters = p.replace(/[^A-Za-z]/g, '')
    if (p.length <= 120 && p.split(/\s+/).length >= 3 && letters.length >= 8 &&
        letters.replace(/[^A-Z]/g, '').length / letters.length > 0.8) head = p
  }
  if (!head) return null
  // A teaser is not a headline: "Introducing..." opens a post well and tells
  // a news reader nothing, so the model writes one instead.
  const h0 = plain(head)
  if (h0.length < 15 || /(\.\.\.|…)$/.test(h0)) return null
  const rest = [...lines.slice(0, at), ...lines.slice(at + 1)].join('\n').trim()
  return { headline: plain(head), body: rest }
}

/** By rule: the first sentence, cut at a word to about ninety characters. */
export function ruleHeadline(body) {
  const p = plain(body)
  const first = (/^(.+?[.!?])(\s|$)/.exec(p)?.[1] ?? p).trim()
  if (first.length <= 90) return first
  return first.slice(0, 90).replace(/\s+\S*$/, '') + '…'
}

export function summarise(body) {
  const p = plain(body)
  if (p.length <= 220) return p
  const cut = p.slice(0, 220)
  const end = cut.lastIndexOf('. ')
  return (end > 120 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '') + '…').trim()
}

/**
 * The homepage notice must never carry casualty figures, whatever the post or
 * the model said: any sentence about people hurt or killed is dropped.
 */
const CASUALTY = /\b(kill|dead|death|died|dies|fatal|casualt|injur|hurt|wounded|surviv|victim|bodies|missing|perish|lost (?:their|his|her) li)|\b\d+\s*(people|passengers|pax|crew|persons|souls|occupants)\b/i
const INCIDENT_WORDS = /\b(crash(ed|es)?|emergency landing|accident|hijack(ed|ing)?|evacuat\w*|runway excursion|engine failure|mayday|ditch(ed|ing)|incident)\b/i

export function safeIncidentNote(note, airline) {
  const kept = String(note ?? '')
    .split(/(?<=[.!?])\s+/)
    .filter((s) => s.trim() && !CASUALTY.test(s))
    .join(' ')
    .trim()
  if (kept.length >= 12) return kept.slice(0, 220)
  return `${airline || 'An alliance airline'} has reported an incident involving one of its aircraft.`
}

/* ------------------------------------------------------------------ */
/*  Grouping                                                           */
/* ------------------------------------------------------------------ */

/**
 * Each author's open messages, in posting order, cut into posts. A message
 * continues its author's current post when it comes within ten minutes of
 * their previous message -- other people may talk in between -- unless it is
 * a reply to something outside that post. A post is ready once its author
 * has been quiet for ten minutes.
 */
export function groupMessages(open, now) {
  const byAuthor = new Map()
  for (const m of [...open].sort((a, b) => a.posted_at - b.posted_at)) {
    const list = byAuthor.get(m.author_id) ?? []
    const cur = list[list.length - 1]
    const last = cur?.[cur.length - 1]
    const joins =
      cur &&
      m.posted_at - last.posted_at <= WINDOW_MS &&
      (!m.reply_to || cur.some((x) => x.message_id === m.reply_to))
    if (joins) cur.push(m)
    else list.push([m])
    byAuthor.set(m.author_id, list)
  }
  const ready = []
  for (const list of byAuthor.values())
    for (const g of list)
      if (now - g[g.length - 1].posted_at > WINDOW_MS) ready.push(g)
  return ready.sort((a, b) => a[0].posted_at - b[0].posted_at)
}

const isImage = (a) =>
  /^image\//.test(a.content_type ?? '') || /\.(png|jpe?g|webp|gif)$/i.test(a.filename ?? '')

export function assemble(group) {
  const body = cleanText(group.map((m) => m.content).filter(Boolean).join('\n\n'))
  const images = group.flatMap((m) => (m.attachments ?? []).filter(isImage))
  return { body, images }
}

/* ------------------------------------------------------------------ */
/*  The model                                                          */
/* ------------------------------------------------------------------ */

const SYSTEM = `You sort posts from the #airlines-news channel of a virtual-airline gaming community. Players roleplay as airlines, agencies and other aviation companies and announce news in character.

For each post return:
- "chatter": true ONLY for posts that are not news at all: conversation, reactions, jokes, questions, complaints, replies like "congrats". Any in-character announcement is news, however small or odd.
- "headline": null if has_headline is true. Otherwise a short news headline (max 12 words) using the post's own words where possible; do not invent facts.
- "category": one of ${CATEGORIES.map((c) => `"${c}"`).join(', ')}.
- "airline": the name of the airline or company the post is mainly about, exactly as the post writes it, or null.
- "incident": true only for a crash, accident, hijack, emergency landing or similar serious event.
- "incident_note": when incident is true, ONE neutral sentence saying which airline had what kind of event and where, WITHOUT any number of people, injuries or deaths. Otherwise null.

Answer with JSON only: {"items":[{"i":0,"chatter":false,"headline":null,"category":"Fleet","airline":"...","incident":false,"incident_note":null}]}`

async function classify(posts) {
  if (!AI_KEY || FIXTURE || posts.length === 0) return null
  try {
    const res = await fetch(AI_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${AI_KEY}` },
      body: JSON.stringify({
        model: AI_MODEL,
        temperature: 0.2,
        messages: [
          { role: 'system', content: SYSTEM },
          {
            role: 'user',
            content: JSON.stringify(
              posts.map((p, i) => ({ i, has_headline: Boolean(p.own), text: p.plainText.slice(0, 2500) })),
            ),
          },
        ],
      }),
    })
    if (!res.ok) {
      log(`model answered ${res.status}; carrying on by rule`)
      return null
    }
    const data = await res.json()
    const text = data.choices?.[0]?.message?.content ?? ''
    const json = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
    const out = new Map()
    for (const it of json.items ?? []) out.set(Number(it.i), it)
    return out
  } catch (e) {
    log(`model unavailable (${e.message}); carrying on by rule`)
    return null
  }
}

/* ------------------------------------------------------------------ */
/*  Airlines                                                           */
/* ------------------------------------------------------------------ */

const norm = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(airlines?|airways|air lines|aviation|group|ltd|inc)\b/g, '')
    .replace(/[^a-z0-9]/g, '')

/**
 * Our roster's airline for a name as a post wrote it, or null. Exact after
 * normalising first, then one roster name containing the other when only one
 * does. Players announce airlines that are not on the roster yet all the
 * time; those stories are published, just without a link.
 */
export function matchAirline(named, roster) {
  const n = norm(named)
  if (n.length < 3) return null
  const exact = roster.filter((r) => r.key === n)
  if (exact.length === 1) return exact[0]
  if (n.length < 5) return null
  const near = roster.filter((r) => r.key.length >= 5 && (r.key.includes(n) || n.includes(r.key)))
  return near.length === 1 ? near[0] : null
}

/* ------------------------------------------------------------------ */
/*  Storage: Supabase, or memory for a fixture run                     */
/* ------------------------------------------------------------------ */

async function sb(path, { method = 'GET', body, prefer, headers = {} } = {}) {
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    method,
    headers: {
      apikey: SECRET,
      authorization: `Bearer ${SECRET}`,
      ...(body !== undefined && !(body instanceof Uint8Array) ? { 'content-type': 'application/json' } : {}),
      ...(prefer ? { prefer } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`${method} ${path.split('?')[0]} answered ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const t = await res.text()
  return t ? JSON.parse(t) : null
}

function memoryStore() {
  const messages = new Map()
  const stories = []
  const state = new Map()
  return {
    stories,
    async getState(k) { return state.get(k) ?? null },
    async setState(k, v) { state.set(k, v) },
    async upsertMessages(rows) { for (const r of rows) messages.set(r.message_id, { ...messages.get(r.message_id), ...r }) },
    async openMessages() { return [...messages.values()].filter((m) => !m.outcome) },
    async storyOfMessage(id) {
      const m = messages.get(id)
      return m?.story_id ? stories.find((s) => s.story_id === m.story_id) ?? null : null
    },
    async editedStories() { return [] },
    async roster() { return [] },
    async markMessages(ids, outcome, storyId) {
      for (const id of ids) Object.assign(messages.get(id), { outcome, story_id: storyId ?? null })
    },
    async insertStory(s) {
      const row = { ...s, story_id: `story-${stories.length + 1}` }
      stories.push(row)
      return row
    },
    async updateStory() {},
    async upload(path) { return `memory://${BUCKET}/${path}` },
    async imageBytes() { return 0 },
    async trim() { return { blanked: 0, deleted: 0 } },
  }
}

function supabaseStore() {
  const enc = encodeURIComponent
  return {
    async getState(k) {
      const r = await sb(`/rest/v1/news_state?key=eq.${enc(k)}&select=value`)
      return r?.[0]?.value ?? null
    },
    async setState(k, v) {
      await sb('/rest/v1/news_state?on_conflict=key', {
        method: 'POST', body: [{ key: k, value: v }], prefer: 'resolution=merge-duplicates',
      })
    },
    async upsertMessages(rows) {
      if (rows.length)
        await sb('/rest/v1/news_messages?on_conflict=message_id', {
          method: 'POST', body: rows, prefer: 'resolution=merge-duplicates',
        })
    },
    async openMessages() {
      const r = await sb(`/rest/v1/news_messages?outcome=is.null&channel_id=eq.${CHANNEL}&select=*&order=posted_at`)
      return r.map((m) => ({ ...m, posted_at: Date.parse(m.posted_at) }))
    },
    async storyOfMessage(id) {
      const m = await sb(`/rest/v1/news_messages?message_id=eq.${enc(id)}&select=story_id`)
      const sid = m?.[0]?.story_id
      if (!sid) return null
      return (await sb(`/rest/v1/news_stories?story_id=eq.${sid}&select=story_id,headline`))?.[0] ?? null
    },
    /** Published stories with a message edited since the story was last written. */
    async editedStories() {
      const msgs = await sb(
        `/rest/v1/news_messages?story_id=not.is.null&edited_at=not.is.null&select=story_id,edited_at&order=edited_at.desc&limit=200`,
      )
      const ids = [...new Set(msgs.map((m) => m.story_id))]
      if (!ids.length) return []
      const stories = await sb(`/rest/v1/news_stories?story_id=in.(${ids.join(',')})&select=story_id,updated_at,headline_from,message_ids`)
      const out = []
      for (const s of stories) {
        const latest = Math.max(...msgs.filter((m) => m.story_id === s.story_id).map((m) => Date.parse(m.edited_at)))
        if (latest > Date.parse(s.updated_at)) {
          const parts = await sb(`/rest/v1/news_messages?message_id=in.(${s.message_ids.join(',')})&select=*&order=posted_at`)
          out.push({ ...s, parts })
        }
      }
      return out
    },
    async roster() {
      const r = await sb('/rest/v1/mv_airline_directory?select=uid,airline_name')
      return r.map((a) => ({ uid: a.uid, name: a.airline_name, key: norm(a.airline_name) })).filter((a) => a.key)
    },
    async markMessages(ids, outcome, storyId) {
      await sb(`/rest/v1/news_messages?message_id=in.(${ids.join(',')})`, {
        method: 'PATCH', body: { outcome, story_id: storyId ?? null },
      })
    },
    async insertStory(s) {
      return (await sb('/rest/v1/news_stories', { method: 'POST', body: s, prefer: 'return=representation' }))[0]
    },
    async updateStory(id, patch) {
      await sb(`/rest/v1/news_stories?story_id=eq.${id}`, { method: 'PATCH', body: patch })
    },
    async upload(path, bytes, type) {
      await sb(`/storage/v1/object/${BUCKET}/${path}`, {
        method: 'POST', body: bytes, headers: { 'content-type': type, 'x-upsert': 'true' },
      })
      return `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${path}`
    },
    async imageBytes() {
      return Number(await sb('/rest/v1/rpc/news_images_bytes', { method: 'POST', body: {} })) || 0
    },
    async trim() {
      const r = await sb('/rest/v1/rpc/news_trim_messages', { method: 'POST', body: { p_days: TRIM_DAYS } })
      return r?.[0] ?? { blanked: 0, deleted: 0 }
    },
  }
}

/* ------------------------------------------------------------------ */
/*  Discord                                                            */
/* ------------------------------------------------------------------ */

async function fetchChannel() {
  if (FIXTURE) return JSON.parse(readFileSync(FIXTURE, 'utf8'))
  const res = await fetch(`https://discord.com/api/v10/channels/${CHANNEL}/messages?limit=100`, {
    headers: { authorization: `Bot ${BOT}` },
  })
  if (!res.ok) throw new Error(`Discord answered ${res.status}: ${(await res.text()).slice(0, 200)}`)
  return res.json()
}

/** Default messages and replies from people; not joins, pins, bots or webhooks. */
function toRow(m) {
  return {
    message_id: m.id,
    channel_id: m.channel_id ?? CHANNEL,
    author_id: m.author?.id ?? 'unknown',
    author_name: m.member?.nick || m.author?.global_name || m.author?.username || null,
    posted_at: m.timestamp,
    edited_at: m.edited_timestamp ?? null,
    content: m.content ?? '',
    attachments: (m.attachments ?? []).map((a) => ({
      id: a.id, url: a.url, proxy_url: a.proxy_url, content_type: a.content_type,
      filename: a.filename, width: a.width, height: a.height,
    })),
    reply_to: m.message_reference?.message_id ?? null,
  }
}

/** A picture, shrunk by Discord's own image proxy to at most 1280 px wide, as WebP. */
async function copyImage(store, folder, a) {
  const src = a.proxy_url || a.url
  if (DRY) return { url: `memory://${BUCKET}/${folder}/${a.id}`, size: 0 }
  const gif = /gif/i.test(a.content_type ?? '') || /\.gif$/i.test(a.filename ?? '')
  let url = src
  if (!gif) {
    const sep = src.includes('?') ? '&' : '?'
    const w = a.width && a.width > MAX_IMAGE_WIDTH ? MAX_IMAGE_WIDTH : a.width
    const h = a.width && a.height && w ? Math.round((a.height * w) / a.width) : undefined
    url = `${src}${sep}format=webp${w ? `&width=${w}` : ''}${h ? `&height=${h}` : ''}`
  }
  const res = await fetch(url)
  if (!res.ok) throw new Error(`picture ${a.id} answered ${res.status}`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  const type = gif ? 'image/gif' : res.headers.get('content-type')?.split(';')[0] || 'image/webp'
  const ext = { 'image/gif': 'gif', 'image/png': 'png', 'image/jpeg': 'jpg' }[type] ?? 'webp'
  return { url: await store.upload(`${folder}/${a.id}.${ext}`, bytes, type), size: bytes.length }
}

/* ------------------------------------------------------------------ */
/*  One pass                                                           */
/* ------------------------------------------------------------------ */

export async function run() {
  // Not set up yet is not a failure: say so and stop, rather than have every
  // ten-minute run fail and email the repository's owner about it.
  const missing = [
    !FIXTURE && !BOT && 'DISCORD_BOT_TOKEN',
    !DRY && !SECRET && 'SUPABASE_SECRET_KEY',
    !DRY && !SUPABASE_URL && 'SUPABASE_URL',
  ].filter(Boolean)
  if (missing.length) {
    log(`not set up yet: missing ${missing.join(', ')}. Nothing read or published.`)
    return { published: [] }
  }
  // A dry run reads Discord and asks the model, but keeps everything in memory.
  const store = DRY ? memoryStore() : supabaseStore()

  // The feature starts when it is switched on: no back-catalogue.
  let start = await store.getState('start_at')
  if (!start) {
    start = FIXTURE ? new Date(0).toISOString() : new Date(NOW - (DRY ? 24 * 3600e3 : 0)).toISOString()
    await store.setState('start_at', start)
    log(`first run: reading from ${start}`)
  }

  const raw = (await fetchChannel()).filter(
    (m) => (m.type === 0 || m.type === 19) && !m.author?.bot && !m.webhook_id &&
      Date.parse(m.timestamp) >= Date.parse(start),
  )
  await store.upsertMessages(raw.map(toRow))
  log(`${raw.length} message(s) in the channel since the start`)

  // Edits to stories already published: rewrite their text, keep the rest.
  for (const s of await store.editedStories()) {
    const { body } = assemble(s.parts.map((m) => ({ ...m, posted_at: Date.parse(m.posted_at) })))
    const own = ownHeadline(body)
    const patch = { body: own ? own.body : body, summary: summarise(own ? own.body : body), updated_at: new Date(NOW).toISOString() }
    if (own && s.headline_from === 'post') patch.headline = own.headline
    await store.updateStory(s.story_id, patch)
    log(`story ${s.story_id} updated after an edit`)
  }

  const open = (await store.openMessages()).map((m) => ({
    ...m, posted_at: typeof m.posted_at === 'number' ? m.posted_at : Date.parse(m.posted_at),
  }))
  const ready = groupMessages(open, NOW)

  const candidates = []
  for (const g of ready) {
    const { body, images } = assemble(g)
    const own = ownHeadline(body)
    const text = own ? own.body : body
    const plainText = plain((own ? own.headline + '. ' : '') + text)
    if (plainText.length < MIN_CHARS) {
      await store.markMessages(g.map((m) => m.message_id), 'short')
      log(`skipped a post of ${plainText.length} characters (under ${MIN_CHARS})`)
      continue
    }
    candidates.push({ g, body, text, images, own, plainText })
  }

  const verdicts = await classify(candidates)
  const roster = candidates.length ? await store.roster() : []
  const published = []
  // What news-images holds now; counted up as this pass adds pictures.
  let imageBytes = candidates.some((c) => c.images.length) ? await store.imageBytes() : 0

  for (const [i, c] of candidates.entries()) {
    const v = verdicts?.get(i) ?? {}
    const ids = c.g.map((m) => m.message_id)
    if (v.chatter === true) {
      await store.markMessages(ids, 'chatter')
      log('skipped a post the model read as chatter')
      continue
    }
    const headline = c.own?.headline || (typeof v.headline === 'string' && v.headline.trim()) || ruleHeadline(c.text)
    const headlineFrom = c.own ? 'post' : v.headline ? 'model' : 'rule'
    const category = CATEGORIES.includes(v.category) ? v.category : 'Announcement'
    const named = typeof v.airline === 'string' && v.airline.trim() ? v.airline.trim() : null
    const airline = named ? matchAirline(named, roster) : null
    // Without the model, an accident is still recognised by its words.
    const incident = verdicts
      ? v.incident === true || category === 'Incident'
      : INCIDENT_WORDS.test(c.plainText)
    if (incident && !verdicts) v.incident_note = (/^(.+?[.!?])(\s|$)/.exec(plain(c.text))?.[1] ?? '').replace(/^(BREAKING|UPDATE|NEWS)\s*:\s*/i, '')

    const first = c.g[0]
    const parent = first.reply_to ? await store.storyOfMessage(first.reply_to) : null

    const images = []
    for (const a of c.images) {
      if (imageBytes >= IMAGE_BUDGET) {
        log(`picture budget reached (${Math.round(imageBytes / 1048576)} MB of ${IMAGE_BUDGET / 1048576}): published without pictures`)
        break
      }
      try {
        const got = await copyImage(store, first.message_id, a)
        images.push(got.url)
        imageBytes += got.size
      } catch (e) {
        log(`a picture could not be copied (${e.message})`)
      }
    }

    const story = {
      first_message: first.message_id,
      message_ids: ids,
      posted_at: new Date(first.posted_at).toISOString(),
      author_id: first.author_id,
      author_name: first.author_name,
      headline: headline.slice(0, 200),
      headline_from: headlineFrom,
      body: c.text,
      summary: summarise(c.text),
      category: incident ? 'Incident' : category,
      airline_named: named,
      airline_uid: airline?.uid ?? null,
      images,
      follow_up_of: parent?.story_id ?? null,
      is_incident: incident,
      incident_note: incident ? safeIncidentNote(v.incident_note, airline?.name || named) : null,
    }
    const row = await store.insertStory(story)
    await store.markMessages(ids, 'story', row.story_id)
    published.push(row)
    log(`published "${story.headline}" (${story.category}${airline ? `, ${airline.name}` : ''}${story.follow_up_of ? ', follow-up' : ''})`)
  }

  // Raw messages past their usefulness: text and picture links go.
  const trimmed = await store.trim()
  if (trimmed.blanked || trimmed.deleted)
    log(`trimmed messages older than ${TRIM_DAYS} days: ${trimmed.blanked} blanked, ${trimmed.deleted} deleted`)

  return { published, store }
}

const invoked = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())
if (invoked) {
  run()
    .then(({ published }) => {
      log(`done: ${published.length} new stor${published.length === 1 ? 'y' : 'ies'}`)
      if (DRY) console.log(JSON.stringify(published, null, 2))
    })
    .catch((e) => {
      console.error('[news] failed:', e.message)
      process.exit(1)
    })
}
