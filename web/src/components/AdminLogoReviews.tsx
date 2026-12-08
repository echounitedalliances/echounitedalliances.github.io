import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { divisionPath } from '../lib/alliance'
import { LOGO_BUCKET, logoUrl, refreshLogos } from '../lib/logos'
import { logoPadding } from './ui'

/**
 * Logos that claimed airlines' owners uploaded (68_airline_logos.sql). Every
 * one waits here: a picture cannot go through the word filter. Shown on a
 * light and a dark tile, since a logo drawn for white can vanish on our dark
 * pages. Admin-only, English-only, like the rest of the dashboard.
 */
type Row = {
  review_id: number
  airline_uid: string
  airline_name: string | null
  carrier_code: string | null
  division_code: string | null
  airline_slug: string | null
  submitted_by: string | null
  path: string
  current_path: string | null
  status: 'pending' | 'approved' | 'rejected' | 'superseded' | 'withdrawn'
  submitted_at: string
  decided_at: string | null
  decision_note: string | null
  /** Who decided, as "name · email"; older decisions carry only the name. */
  decided_by: string | null
}

/** One line of the logo log (71_logo_audit.sql): append-only, every step. */
type LogRow = {
  at: string
  event: 'submitted' | 'approved' | 'rejected' | 'superseded' | 'withdrawn' | 'removed'
  airline_uid: string | null
  airline_name: string | null
  carrier_code: string | null
  division_code: string | null
  airline_slug: string | null
  review_id: number | null
  actor_name: string | null
  actor_email: string | null
  note: string | null
}

const EVENT: Record<LogRow['event'], string> = {
  submitted: 'uploaded',
  approved: 'published',
  rejected: 'turned down',
  superseded: 'replaced by a newer upload',
  withdrawn: 'withdrawn',
  removed: 'taken down',
}

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

function Tile({ src, dark }: { src: string; dark?: boolean }) {
  return (
    <div
      className="grid h-[88px] w-[88px] place-items-center border border-edge p-2"
      style={{ background: dark ? '#0b0d12' : '#f4f5f7' }}
    >
      <img src={src} alt="" className="max-h-full max-w-full object-contain" />
    </div>
  )
}

/** The logo as the site will draw it: the airline page's 62 px tile and a list's 40 px one. */
function AsShown({ src }: { src: string }) {
  return (
    <div className="flex items-end gap-2" title="As the site shows it">
      {[62, 40].map((size) => (
        <div
          key={size}
          className="mark mark-logo"
          style={{ width: size, height: size, borderRadius: Math.round(size * 0.18), padding: logoPadding(size) }}
        >
          <img src={src} alt="" />
        </div>
      ))}
    </div>
  )
}

export default function AdminLogoReviews() {
  const { resonant } = useAuth()
  const isAdmin = resonant?.is_admin ?? false
  const [rows, setRows] = useState<Row[] | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const [notes, setNotes] = useState<Record<number, string>>({})
  const [log, setLog] = useState<LogRow[] | null>(null)
  const [showLog, setShowLog] = useState(false)

  const loadLog = useCallback(async () => {
    const { data, error: e } = await supabase.rpc('admin_logo_log', { p_limit: 300 })
    if (e) setError(e.message)
    else setLog((data as LogRow[]) ?? [])
  }, [])

  useEffect(() => {
    if (isAdmin && showLog) void loadLog()
  }, [isAdmin, showLog, loadLog])

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc('admin_logo_reviews_list', { p_status: showAll ? 'all' : 'pending' })
    if (e) {
      setError(e.message)
      setRows([])
      return
    }
    setError(null)
    setRows((data as Row[]) ?? [])
  }, [showAll])

  useEffect(() => {
    if (isAdmin) void load()
  }, [isAdmin, load])

  if (!isAdmin) return null
  const pending = (rows ?? []).filter((r) => r.status === 'pending').length

  const decide = async (id: number, approve: boolean) => {
    setBusy(id)
    setError(null)
    const { data, error: e } = await supabase.rpc('admin_decide_logo_review', {
      p_review_id: id,
      p_approve: approve,
      p_note: notes[id]?.trim() || null,
    })
    if (e) setError(e.message)
    else {
      // The turned-down upload, or the logo an approval replaced.
      if (data) void supabase.storage.from(LOGO_BUCKET).remove([data as string])
      if (approve) refreshLogos()
      await load()
      if (showLog) await loadLog()
    }
    setBusy(null)
  }

  return (
    <section className="panel mt-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h2 className="mono text-[11px] uppercase tracking-[0.12em] text-ink-faint">
          Airline logos
          {pending > 0 && (
            <span className="ml-3 border border-[color:var(--color-warn)] px-2 py-0.5 text-warn">{pending} waiting</span>
          )}
        </h2>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            aria-pressed={showAll}
            className={`chip ${showAll ? 'chip-on' : ''}`}
          >
            {showAll ? 'All' : 'Waiting only'}
          </button>
          <button
            type="button"
            onClick={() => setShowLog((v) => !v)}
            aria-pressed={showLog}
            className={`chip ${showLog ? 'chip-on' : ''}`}
          >
            Log
          </button>
        </div>
      </div>
      <p className="mt-2 max-w-[70ch] text-[12px] text-ink-faint">
        Logos uploaded by the members who claimed an airline. Nothing shows on the site until you publish
        it; turning one down deletes the file and shows the owner your note.
      </p>
      {showLog && (
        <div className="mt-4 border border-edge">
          <p className="border-b border-edge-soft px-4 py-2 text-[12px] text-ink-faint">
            Every logo step, newest first: who did it, and when. Nobody can edit or delete this log.
          </p>
          {log === null ? (
            <p className="px-4 py-3 text-sm text-ink-dim">Loading…</p>
          ) : log.length === 0 ? (
            <p className="px-4 py-3 text-sm text-ink-dim">Nothing logged yet.</p>
          ) : (
            <ul className="max-h-[420px] overflow-auto">
              {log.map((x, i) => (
                <li key={i} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-edge-soft px-4 py-2 text-[13px] last:border-0">
                  <span className="mono w-[118px] shrink-0 text-[11px] text-ink-faint">{when(x.at)}</span>
                  <span className="text-ink">
                    {x.division_code && x.airline_slug ? (
                      <Link to={divisionPath(x.division_code, x.airline_slug)} className="hover:text-cyan">
                        {x.airline_name ?? 'Unknown airline'}
                      </Link>
                    ) : (
                      (x.airline_name ?? 'Unknown airline')
                    )}
                  </span>
                  <span className={x.event === 'approved' ? 'text-good' : x.event === 'rejected' || x.event === 'removed' ? 'text-danger' : 'text-ink-dim'}>
                    {EVENT[x.event]}
                  </span>
                  <span className="text-ink-faint">
                    by {x.actor_name ?? 'unknown'}
                    {x.actor_email && <span className="mono text-[11px]"> · {x.actor_email}</span>}
                  </span>
                  {x.note && <span className="w-full pl-[130px] text-[12px] text-ink-faint">Note: {x.note}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {error && (
        <p className="mt-4 border-l-2 border-l-[color:var(--color-danger)] pl-3 text-sm text-danger">{error}</p>
      )}
      {rows === null ? null : rows.length === 0 ? (
        <p className="mt-4 text-sm text-ink-dim">{showAll ? 'No logos yet.' : 'Nothing waiting.'}</p>
      ) : (
        <ul className="mt-4 flex flex-col gap-3">
          {rows.map((r) => (
            <li key={r.review_id} className="border border-edge p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <span className="text-ink">
                  {r.division_code && r.airline_slug ? (
                    <Link to={divisionPath(r.division_code, r.airline_slug)} className="hover:text-cyan">
                      {r.airline_name ?? r.carrier_code ?? 'Unknown airline'}
                    </Link>
                  ) : (
                    (r.airline_name ?? 'Unknown airline')
                  )}
                  {r.carrier_code && <span className="mono ml-2 text-[11px] text-cyan">{r.carrier_code}</span>}
                </span>
                <span className="mono text-[11px] uppercase tracking-[0.12em] text-ink-faint">
                  {r.status} · {when(r.submitted_at)}
                </span>
              </div>
              <p className="mt-1 text-[12px] text-ink-faint">By {r.submitted_by ?? 'unknown'}</p>
              <div className="mt-3 flex flex-wrap items-end gap-3">
                {r.status !== 'rejected' && <Tile src={logoUrl(r.path)} />}
                {r.status !== 'rejected' && <Tile src={logoUrl(r.path)} dark />}
                {r.status !== 'rejected' && <AsShown src={logoUrl(r.path)} />}
                {r.status === 'pending' && r.current_path && (
                  <div className="ml-3 text-[11px] text-ink-faint">
                    <div className="mb-1">Replaces</div>
                    <Tile src={logoUrl(r.current_path)} />
                  </div>
                )}
              </div>
              {r.status === 'pending' && (
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <input
                    value={notes[r.review_id] ?? ''}
                    onChange={(e) => setNotes((n) => ({ ...n, [r.review_id]: e.target.value }))}
                    placeholder="Note to the owner (optional, shown if turned down)"
                    className="min-w-[220px] flex-1 border border-edge bg-ground-2 px-3 py-2 text-sm text-ink outline-none placeholder:text-ink-faint focus:border-accent"
                  />
                  <button
                    type="button"
                    disabled={busy === r.review_id}
                    onClick={() => void decide(r.review_id, true)}
                    className="mono border border-[color:var(--color-good)] px-4 py-1.5 text-[10px] uppercase tracking-[0.14em] text-good transition-colors hover:bg-[color:var(--color-good)] hover:text-[#050505]"
                  >
                    Publish
                  </button>
                  <button
                    type="button"
                    disabled={busy === r.review_id}
                    onClick={() => void decide(r.review_id, false)}
                    className="mono border border-edge px-4 py-1.5 text-[10px] uppercase tracking-[0.14em] text-ink-faint transition-colors hover:border-[color:var(--color-danger)] hover:text-danger"
                  >
                    Turn down
                  </button>
                </div>
              )}
              {(r.status === 'approved' || r.status === 'rejected') && (
                <p className="mt-2 text-[12px] text-ink-dim">
                  {r.status === 'approved' ? 'Published' : 'Turned down'} by {r.decided_by ?? 'unknown'}
                  {r.decided_at && ` · ${when(r.decided_at)}`}
                </p>
              )}
              {r.status !== 'pending' && r.decision_note && (
                <p className="mt-2 text-[12px] text-ink-faint">Note: {r.decision_note}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
