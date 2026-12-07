import type { ReactNode } from 'react'

/**
 * A Discord post, drawn as the author formatted it: headings, bold, italics,
 * underline, strike, quotes, lists and links.
 *
 * Built as React elements, never as HTML: the text is whatever a player typed,
 * so nothing in it can become markup. Links open only over http(s).
 */

const INLINE =
  /(\[([^\]]+)\]\((https?:\/\/[^)\s]+)\))|(\*\*([^*]+)\*\*)|(__([^_]+)__)|(~~([^~]+)~~)|(`([^`]+)`)|(\*([^*\s][^*]*)\*)|(\b_([^_]+)_\b)|(https?:\/\/[^\s<]+[^\s<.,;:!?)"'])/

function inline(text: string, key = 'i'): ReactNode[] {
  const out: ReactNode[] = []
  let rest = text
  let n = 0
  while (rest) {
    const m = INLINE.exec(rest)
    if (!m) {
      out.push(rest)
      break
    }
    if (m.index > 0) out.push(rest.slice(0, m.index))
    const k = `${key}-${n++}`
    const link = (href: string, label: ReactNode) => (
      <a key={k} href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-cyan underline underline-offset-2">
        {label}
      </a>
    )
    if (m[1]) out.push(link(m[3], inline(m[2], k)))
    else if (m[4]) out.push(<strong key={k} className="text-ink">{inline(m[5], k)}</strong>)
    else if (m[6]) out.push(<u key={k}>{inline(m[7], k)}</u>)
    else if (m[8]) out.push(<s key={k}>{inline(m[9], k)}</s>)
    else if (m[10]) out.push(<code key={k} className="mono text-[0.92em]">{m[11]}</code>)
    else if (m[12]) out.push(<em key={k}>{inline(m[13], k)}</em>)
    else if (m[14]) out.push(<em key={k}>{inline(m[15], k)}</em>)
    else if (m[16]) out.push(link(m[16], m[16].replace(/^https?:\/\//, '')))
    rest = rest.slice(m.index + m[0].length)
  }
  return out
}

export default function DiscordText({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  const lines = text.split('\n')
  let para: string[] = []
  let list: { ordered: boolean; items: string[] } | null = null

  const flushPara = () => {
    if (!para.length) return
    const k = blocks.length
    blocks.push(
      <p key={k} className="mb-3 leading-relaxed">
        {para.flatMap((l, i) => (i ? [<br key={`b${i}`} />, ...inline(l, `${k}-${i}`)] : inline(l, `${k}-${i}`)))}
      </p>,
    )
    para = []
  }
  const flushList = () => {
    if (!list) return
    const k = blocks.length
    const items = list.items.map((it, i) => <li key={i}>{inline(it, `${k}-${i}`)}</li>)
    blocks.push(
      list.ordered ? (
        <ol key={k} className="mb-3 list-decimal space-y-1 pl-6">{items}</ol>
      ) : (
        <ul key={k} className="mb-3 list-disc space-y-1 pl-6">{items}</ul>
      ),
    )
    list = null
  }

  for (const line of lines) {
    const t = line.trim()
    const h = /^(#{1,3})\s+(.+)$/.exec(t)
    const q = /^>\s?(.*)$/.exec(t)
    const ul = /^[-*•]\s+(.+)$/.exec(t)
    const ol = /^\d+[.)]\s+(.+)$/.exec(t)
    if (!t) {
      flushPara()
      flushList()
    } else if (h) {
      flushPara()
      flushList()
      const k = blocks.length
      blocks.push(
        <p key={k} className={`display mb-2 mt-4 text-ink ${h[1].length === 1 ? 'text-xl' : 'text-lg'}`}>
          {inline(h[2], String(k))}
        </p>,
      )
    } else if (q) {
      flushPara()
      flushList()
      const k = blocks.length
      blocks.push(
        <blockquote key={k} className="mb-3 border-l-2 border-edge pl-3 italic">
          {inline(q[1], String(k))}
        </blockquote>,
      )
    } else if (ul || ol) {
      flushPara()
      const ordered = Boolean(ol)
      if (list && list.ordered !== ordered) flushList()
      if (!list) list = { ordered, items: [] }
      list.items.push((ul ?? ol)![1])
    } else {
      flushList()
      para.push(t)
    }
  }
  flushPara()
  flushList()
  return <div className="text-ink-dim">{blocks}</div>
}
