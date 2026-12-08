import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { divisionPath } from '../lib/alliance'
import type { MemberSiteRow } from '../lib/types'
import { GRADE, KIND, NoticeBody } from './MemberSite'
import { GRADES, GRADE_HELP } from './MemberSiteFields'

/**
 * Websites proposed by the members who claimed an airline
 * (73_airline_site_requests.sql). Publishing one makes it a member website
 * like any other (AdminMemberSites below edits it afterwards), so the admin
 * says here what only an admin can: how far its data can be trusted, and the
 * notice visitors read before they leave for it. Admin-only, English-only,
 * like the rest of the dashboard.
 */
type Row = {
  request_id: number
  airline_uid: string
  airline_name: string | null
  carrier_code: string | null
  division_code: string | null
  airline_slug: string | null
  submitted_by: string | null
  url: string
  site_name: string
  kind: MemberSiteRow['kind']
  about: string | null
  flags: string[]
  status: 'pending' | 'approved' | 'rejected' | 'superseded' | 'withdrawn'
  submitted_at: string
  decided_at: string | null
  decision_note: string | null
  decided_by: string | null
  current_site: string | null
  current_url: string | null
  current_shared: boolean
}

type Draft = { grade: MemberSiteRow['data_grade']; notice: string; note: string }

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

const field =
  'w-full border border-edge bg-ground-2 px-3 py-2 text-sm text-ink outline-none placeholder:text-ink-faint focus:border-accent'

export default function AdminSiteRequests() {
  const { resonant } = useAuth()
  const isAdmin = resonant?.is_admin ?? false
  const [rows, setRows] = useState<Row[] | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const [drafts, setDrafts] = useState<Record<number, Draft>>({})

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc('admin_site_requests_list', { p_status: showAll ? 'all' : 'pending' })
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

  const draftOf = (r: Row): Draft =>
    drafts[r.request_id] ?? { grade: 'unverified', notice: r.about ?? '', note: '' }
  const edit = (r: Row, patch: Partial<Draft>) =>
    setDrafts((d) => ({ ...d, [r.request_id]: { ...draftOf(r), ...patch } }))

  const decide = async (r: Row, approve: boolean) => {
    const d = draftOf(r)
    if (approve && !d.notice.trim()) {
      setError('Write the notice visitors read before they leave for this website.')
      return
    }
    setBusy(r.request_id)
    setError(null)
    const { error: e } = await supabase.rpc('admin_decide_site_request', {
      p_request_id: r.request_id,
      p_approve: approve,
      p_note: d.note.trim() || null,
      p_data_grade: d.grade,
      p_data_note: d.notice.trim() || null,
    })
    if (e) setError(e.message)
    else await load()
    setBusy(null)
  }

  return (
    <section className="panel mt-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h2 className="mono text-[11px] uppercase tracking-[0.12em] text-ink-faint">
          Airline websites
          {pending > 0 && (
            <span className="ml-3 border border-[color:var(--color-warn)] px-2 py-0.5 text-warn">{pending} waiting</span>
          )}
        </h2>
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          aria-pressed={showAll}
          className={`chip ${showAll ? 'chip-on' : ''}`}
        >
          {showAll ? 'All' : 'Waiting only'}
        </button>
      </div>
      <p className="mt-2 max-w-[70ch] text-[12px] text-ink-faint">
        Websites proposed by the members who claimed an airline. Open the link and check it first. Publishing gives
        the airline page a “Visit” button behind the notice you write here; you can edit it later under Member
        websites. Turning one down shows the owner your note.
      </p>
      {error && (
        <p className="mt-4 border-l-2 border-l-[color:var(--color-danger)] pl-3 text-sm text-danger">{error}</p>
      )}
      {rows === null ? null : rows.length === 0 ? (
        <p className="mt-4 text-sm text-ink-dim">{showAll ? 'No websites proposed yet.' : 'Nothing waiting.'}</p>
      ) : (
        <ul className="mt-4 flex flex-col gap-3">
          {rows.map((r) => {
            const d = draftOf(r)
            return (
              <li key={r.request_id} className="border border-edge p-4">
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

                <dl className="mt-3 grid grid-cols-[110px_1fr] gap-x-3 gap-y-1 text-[13px]">
                  <dt className="text-ink-faint">Address</dt>
                  <dd className="min-w-0 break-all">
                    <a href={r.url} target="_blank" rel="noopener noreferrer nofollow" className="text-cyan hover:underline">
                      {r.url}
                    </a>
                  </dd>
                  <dt className="text-ink-faint">Name</dt>
                  <dd className="text-ink">{r.site_name}</dd>
                  <dt className="text-ink-faint">Kind</dt>
                  <dd className="text-ink-dim">It {KIND[r.kind]}</dd>
                  {r.about && (
                    <>
                      <dt className="text-ink-faint">Owner says</dt>
                      <dd className="whitespace-pre-line text-ink-dim">{r.about}</dd>
                    </>
                  )}
                  {r.status === 'pending' && r.current_site && (
                    <>
                      <dt className="text-ink-faint">Replaces</dt>
                      <dd className="text-ink-dim">
                        {r.current_site} ({r.current_url})
                        {r.current_shared && ' — a group site: publishing moves only this airline off it'}
                      </dd>
                    </>
                  )}
                </dl>
                {r.flags.length > 0 && (
                  <p className="mt-2 text-[12px] text-warn">Word filter: {r.flags.join(', ')}</p>
                )}

                {r.status === 'pending' && (
                  <div className="mt-4 flex flex-col gap-3 border-t border-edge-soft pt-4">
                    <label className="block">
                      <span className="eyebrow mb-1.5 block text-ink-faint">How far its data can be trusted</span>
                      <select
                        value={d.grade}
                        onChange={(e) => edit(r, { grade: e.target.value as Draft['grade'] })}
                        className={field}
                      >
                        {GRADES.map((g) => (
                          <option key={g} value={g}>
                            {GRADE[g].label}: {GRADE_HELP[g]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      <span className="eyebrow mb-1.5 block text-ink-faint">Notice visitors read before leaving</span>
                      <textarea
                        rows={3}
                        maxLength={1000}
                        value={d.notice}
                        onChange={(e) => edit(r, { notice: e.target.value })}
                        placeholder="One or two sentences for a traveller: what the site has, and how well it matches our schedule."
                        className={field}
                      />
                    </label>
                    {d.notice.trim() && (
                      <div className="border border-edge-soft bg-surface p-4">
                        <p className="eyebrow mb-3 text-ink-faint">Preview: Visit {r.site_name}</p>
                        <NoticeBody
                          site={{
                            site_name: r.site_name,
                            data_grade: d.grade,
                            data_note: d.notice.trim(),
                            kind: r.kind,
                            checked_on: new Date().toISOString().slice(0, 10),
                            alt_url: null,
                            alt_label: null,
                            also_serves: null,
                          }}
                          actions={null}
                        />
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-3">
                      <input
                        value={d.note}
                        onChange={(e) => edit(r, { note: e.target.value })}
                        placeholder="Note to the owner (optional, shown if turned down)"
                        className={`${field} min-w-[220px] flex-1`}
                      />
                      <button
                        type="button"
                        disabled={busy === r.request_id}
                        onClick={() => void decide(r, true)}
                        className="mono border border-[color:var(--color-good)] px-4 py-1.5 text-[10px] uppercase tracking-[0.14em] text-good transition-colors hover:bg-[color:var(--color-good)] hover:text-[#050505]"
                      >
                        Publish
                      </button>
                      <button
                        type="button"
                        disabled={busy === r.request_id}
                        onClick={() => void decide(r, false)}
                        className="mono border border-edge px-4 py-1.5 text-[10px] uppercase tracking-[0.14em] text-ink-faint transition-colors hover:border-[color:var(--color-danger)] hover:text-danger"
                      >
                        Turn down
                      </button>
                    </div>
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
            )
          })}
        </ul>
      )}
    </section>
  )
}
