import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import Modal from './Modal'
import AdminSection from './AdminSection'

/**
 * Start the weekly data refresh by hand (76_weekly_refresh_log.sql).
 *
 * It runs by itself every evening; this is for when the data has to be
 * fresher than that. A refresh is not free -- about 35 minutes of a monthly
 * compute allowance, every division's data rebuilt, and the heaviest load
 * this free-plan database sees -- so the button always asks
 * first, and asks harder inside four hours of the last one. The database
 * holds the same line (admin_start_weekly refuses an unconfirmed start inside
 * four hours, and any start while one is still running), so this page is the
 * friendly half of the rule, not the only half.
 */

type Status = {
  now: string
  last_finished_at: string | null
  finished_last_24h: number
  last_request: { at: string; source: string; by: string | null } | null
  running: boolean
  can_start: boolean
}

const RECENT_HOURS = 4
/** The evening run, in UTC: supabase/weekly_dispatch.sql in the private repository. */
const SCHEDULE_UTC_HOUR = 17
const SCHEDULE_UTC_MINUTE = 30

function ago(fromIso: string, nowIso: string): string {
  const mins = Math.max(0, Math.round((Date.parse(nowIso) - Date.parse(fromIso)) / 60000))
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  if (h < 48) return m ? `${h} h ${m} min ago` : `${h} h ago`
  return `${Math.round(h / 24)} days ago`
}

function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    weekday: 'short', hour: '2-digit', minute: '2-digit',
  })
}

/** The evening run in the viewer's own clock, so admins anywhere read it right. */
function scheduleLocal(): string {
  const d = new Date()
  d.setUTCHours(SCHEDULE_UTC_HOUR, SCHEDULE_UTC_MINUTE, 0, 0)
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

function requestedBy(r: NonNullable<Status['last_request']>): string {
  if (r.source === 'schedule') return 'by the evening schedule'
  return r.by ? `from this dashboard by ${r.by}` : 'from this dashboard'
}

const btnGood =
  'mono border border-[color:var(--color-good)] px-4 py-2 text-[11px] uppercase tracking-[0.14em] text-good transition-colors hover:bg-[color:var(--color-good)] hover:text-[#050505] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-good'
const btnWarn =
  'mono border border-[color:var(--color-warn)] px-4 py-2 text-[11px] uppercase tracking-[0.14em] text-warn transition-colors hover:bg-[color:var(--color-warn)] hover:text-[#050505] disabled:cursor-not-allowed disabled:opacity-40'
const btnQuiet =
  'mono border border-edge px-4 py-2 text-[11px] uppercase tracking-[0.14em] text-ink-faint transition-colors hover:text-ink'

export default function AdminDataRefresh() {
  const [status, setStatus] = useState<Status | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [startedAt, setStartedAt] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc('admin_weekly_status')
    if (e) {
      setError(e.message)
      return
    }
    setStatus(data as Status)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // While one is running, look again each minute, so the page notices it end.
  useEffect(() => {
    if (!status?.running) return
    const id = window.setInterval(() => void load(), 60_000)
    return () => window.clearInterval(id)
  }, [status?.running, load])

  const recent =
    !!status?.last_finished_at &&
    Date.parse(status.now) - Date.parse(status.last_finished_at) < RECENT_HOURS * 3600_000

  async function start() {
    setBusy(true)
    setError(null)
    const { data, error: e } = await supabase.rpc('admin_start_weekly', { p_confirm_recent: recent })
    setBusy(false)
    setAsking(false)
    if (e) {
      setError(e.message)
    } else {
      setStartedAt((data as { requested_at: string }).requested_at)
    }
    await load()
  }

  return (
    <AdminSection
      id="data"
      title="Site data"
      defaultOpen
      badge={
        status?.running
          ? { text: 'refreshing now', tone: 'warn' }
          : status?.last_finished_at
            ? { text: `updated ${ago(status.last_finished_at, status.now)}`, tone: recent ? 'warn' : 'dim' }
            : null
      }
      actions={
        <button
          type="button"
          className={btnGood}
          disabled={!status || busy || status.running || !status.can_start}
          onClick={() => setAsking(true)}
        >
          Run the update now
        </button>
      }
    >
      <p className="max-w-2xl text-[14px] leading-relaxed text-ink-dim">
        The site's figures update by themselves every evening at {SCHEDULE_UTC_HOUR}:{String(SCHEDULE_UTC_MINUTE).padStart(2, '0')} UTC ({scheduleLocal()} your
        time). Start one here only when they have to be fresher than that. It takes about 35&ndash;40 minutes, and
        the site changes when it finishes.
      </p>

      {status && (
        <dl className="mt-4 grid gap-x-8 gap-y-2 text-[13px] sm:grid-cols-[max-content_1fr]">
          <dt className="text-ink-faint">Last refreshed</dt>
          <dd className={recent ? 'text-warn' : ''}>
            {status.last_finished_at
              ? `${when(status.last_finished_at)} (${ago(status.last_finished_at, status.now)})`
              : 'not recorded yet'}
          </dd>
          <dt className="text-ink-faint">Refreshes in the last 24 hours</dt>
          <dd>{status.finished_last_24h}</dd>
          {status.last_request && (
            <>
              <dt className="text-ink-faint">Last started</dt>
              <dd>
                {when(status.last_request.at)}, {requestedBy(status.last_request)}
              </dd>
            </>
          )}
        </dl>
      )}

      {status?.running && (
        <p className="mt-4 text-[13px] text-warn">
          A refresh started {ago(status.last_request!.at, status.now)} is probably still running. This page checks
          again every minute.
        </p>
      )}
      {startedAt && !error && (
        <p className="mt-4 text-[13px] text-good">
          Started at {when(startedAt)}. Give it about 35&ndash;40 minutes; the figures on the site change when it
          finishes.
        </p>
      )}
      {status && !status.can_start && (
        <p className="mt-4 text-[13px] text-warn">Starting a refresh from here is not set up on this database.</p>
      )}
      {error && <p className="mt-4 text-[13px] text-danger">{error}</p>}

      {asking && status && (
        <Modal
          title={
            recent && status.last_finished_at
              ? `The data was refreshed ${ago(status.last_finished_at, status.now)}`
              : 'Start a refresh now?'
          }
          labelledBy="weekly-refresh-title"
          onClose={() => !busy && setAsking(false)}
        >
          {recent && status.last_finished_at ? (
            <div className="space-y-3 text-[14px] leading-relaxed">
              <p className="text-warn">
                The last refresh finished at {when(status.last_finished_at)}, under {RECENT_HOURS} hours ago.
              </p>
              <p className="text-ink-dim">
                Each refresh rebuilds every division&rsquo;s data, uses about 35 minutes of the monthly compute
                allowance, and puts the heaviest load the database ever sees on it. To conserve usage,
                please keep refreshes to <strong className="text-ink">at most two a day</strong>, counting the
                automatic evening one.
              </p>
              <p className="text-ink-dim">
                Refreshes in the last 24 hours: <strong className="text-ink">{status.finished_last_24h}</strong>
              </p>
            </div>
          ) : (
            <div className="space-y-3 text-[14px] leading-relaxed text-ink-dim">
              <p>
                It takes about 35&ndash;40 minutes, and the site changes when it finishes. To conserve usage,
                please keep refreshes to <strong className="text-ink">at most two a day</strong>, counting the
                automatic evening one.
              </p>
              <p>
                Refreshes in the last 24 hours: <strong className="text-ink">{status.finished_last_24h}</strong>
              </p>
            </div>
          )}
          <div className="mt-6 flex flex-wrap gap-3">
            <button type="button" className={recent ? btnWarn : btnGood} disabled={busy} onClick={() => void start()}>
              {busy ? 'Starting…' : recent ? 'Run it anyway' : 'Start the refresh'}
            </button>
            <button type="button" className={btnQuiet} disabled={busy} onClick={() => setAsking(false)}>
              Cancel
            </button>
          </div>
        </Modal>
      )}
    </AdminSection>
  )
}
