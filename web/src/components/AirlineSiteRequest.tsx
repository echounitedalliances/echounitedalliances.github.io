import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import type { MemberSiteRow } from '../lib/types'
import { tapError, tapSuccess } from '../lib/haptics'
import { useT } from '../lib/i18n'
import { KIND } from './MemberSite'

type SiteRequest = {
  airline_uid: string
  url: string
  site_name: string
  kind: MemberSiteRow['kind']
  about: string | null
  status: 'pending' | 'rejected' | 'approved'
  submitted_at: string
  decided_at: string | null
  decision_note: string | null
}

const KINDS: MemberSiteRow['kind'][] = ['booking', 'brochure', 'aggregator', 'account']
const input = 'w-full border border-edge bg-ground-2 px-3 py-2 text-sm text-ink outline-none focus:border-accent'

/**
 * The website of an airline the signed-in member has claimed
 * (73_airline_site_requests.sql): propose one for the "Visit ..." button on
 * the airline's page, see whether it is still waiting for an admin, or take
 * it down. Every website is checked by an admin, who also writes the notice
 * visitors read before they leave for it.
 */
export default function AirlineSiteRequest({ airlineUid, airlineName }: { airlineUid: string; airlineName: string }) {
  const t = useT()
  const [live, setLive] = useState<MemberSiteRow | null>(null)
  const [request, setRequest] = useState<SiteRequest | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [kind, setKind] = useState<MemberSiteRow['kind']>('booking')
  const [about, setAbout] = useState('')

  const load = useCallback(async () => {
    const [site, mine] = await Promise.all([
      supabase.rpc('airline_site', { p_uid: airlineUid }),
      supabase.rpc('my_site_requests'),
    ])
    setLive(((site.data as MemberSiteRow[]) ?? [])[0] ?? null)
    setRequest(((mine.data as SiteRequest[]) ?? []).find((r) => r.airline_uid === airlineUid) ?? null)
  }, [airlineUid])

  useEffect(() => {
    void load()
  }, [load])

  const waiting = request?.status === 'pending'

  const start = () => {
    const from = waiting ? request : null
    setUrl(from?.url ?? live?.url ?? 'https://')
    setName(from?.site_name ?? live?.site_name ?? airlineName)
    setKind(from?.kind ?? live?.kind ?? 'booking')
    setAbout(from?.about ?? '')
    setError(null)
    setOpen(true)
  }

  const send = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const { error: err } = await supabase.rpc('submit_airline_site', {
      p_airline_uid: airlineUid,
      p_url: url.trim(),
      p_site_name: name.trim(),
      p_kind: kind,
      p_about: about.trim() || null,
    })
    if (err) {
      tapError()
      setError(err.message)
    } else {
      tapSuccess()
      setOpen(false)
      await load()
    }
    setBusy(false)
  }

  const remove = async () => {
    setBusy(true)
    setError(null)
    const { error: err } = await supabase.rpc('remove_airline_site', { p_airline_uid: airlineUid })
    if (err) setError(err.message)
    else await load()
    setBusy(false)
  }

  const shownUrl = (u: string) => u.replace(/^https:\/\//, '').replace(/\/$/, '')

  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <span className="eyebrow text-ink-faint">{t('Website')}</span>
        {live ? (
          <a href={live.url} target="_blank" rel="noopener noreferrer" className="min-w-0 truncate text-sm text-cyan hover:underline">
            {shownUrl(live.url)}
          </a>
        ) : (
          <span className="text-sm text-ink-faint">{t('None yet')}</span>
        )}
        {!open && (
          <button
            type="button"
            disabled={busy}
            onClick={start}
            className="mono text-[11px] uppercase tracking-[0.14em] text-cyan hover:text-ink"
          >
            {live || waiting ? t('Change website') : t('Add website')}
          </button>
        )}
        {!open && (live || waiting) && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void remove()}
            className="mono text-[11px] uppercase tracking-[0.14em] text-ink-faint hover:text-danger"
          >
            {t('Remove website')}
          </button>
        )}
      </div>
      <p className="mt-1 text-[12px] text-ink-faint">
        {waiting
          ? t('{url} is waiting for an admin to check it. Until then your page stays as it is.', { url: shownUrl(request.url) })
          : request?.status === 'rejected'
            ? `${t('An admin turned down your last website.')}${request.decision_note ? ` ${request.decision_note}` : ''}`
            : t('Your airline page can link to your own website. An admin checks every website before it shows, and adds a short note visitors read before they leave.')}
      </p>

      {open && (
        <form onSubmit={(e) => void send(e)} className="mt-3 flex flex-col gap-3 border border-edge-soft bg-surface px-4 py-3">
          <label className="block">
            <span className="eyebrow mb-1.5 block text-ink-faint">{t('Address')}</span>
            <input
              type="url"
              required
              inputMode="url"
              maxLength={500}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://"
              className={input}
            />
          </label>
          <label className="block">
            <span className="eyebrow mb-1.5 block text-ink-faint">{t("Website's name")}</span>
            <input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className={input} />
          </label>
          <label className="block">
            <span className="eyebrow mb-1.5 block text-ink-faint">{t('What it is')}</span>
            <select value={kind} onChange={(e) => setKind(e.target.value as MemberSiteRow['kind'])} className={input}>
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`{site} ${KIND[k]}.`, { site: name.trim() || airlineName })}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="eyebrow mb-1.5 block text-ink-faint">{t('For the admin (optional)')}</span>
            <textarea
              rows={3}
              maxLength={500}
              value={about}
              onChange={(e) => setAbout(e.target.value)}
              placeholder={t('What visitors will find there, and how up to date its schedule is.')}
              className={input}
            />
          </label>
          {error && <p className="text-[12px] text-danger">{error}</p>}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <button
              type="submit"
              disabled={busy}
              className="mono text-[11px] uppercase tracking-[0.14em] text-cyan hover:text-ink disabled:opacity-50"
            >
              {busy ? t('Sending…') : t('Send for review')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setOpen(false)}
              className="mono text-[11px] uppercase tracking-[0.14em] text-ink-faint hover:text-ink"
            >
              {t('Cancel')}
            </button>
          </div>
        </form>
      )}
      {!open && error && <p className="mt-1 text-[12px] text-danger">{error}</p>}
    </div>
  )
}
