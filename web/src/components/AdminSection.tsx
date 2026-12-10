import { useCallback, useEffect, useState } from 'react'

/**
 * One panel of the admin dashboard, which opens and closes.
 *
 * The dashboard is eleven panels, and fully expanded it ran to several
 * screens of lists an admin had to scroll past to reach the one they wanted.
 * So each panel shows only its name and how much is in it until it is
 * opened.
 *
 * What opens by itself is the point: a queue with something waiting opens, so
 * work is never hidden behind a click, and everything else stays shut. Once
 * an admin opens or closes a panel themselves, that choice is remembered in
 * their browser and beats the default from then on.
 *
 * The panel's own contents are always mounted, open or not -- that is what
 * lets a closed panel still say "3 waiting". Closed, they are hidden with
 * `hidden`, so they are out of the page for a screen reader too.
 */

const KEY = 'echo.admin.sections'

type Stored = Record<string, boolean>

function read(): Stored {
  try {
    const raw = localStorage.getItem(KEY)
    const v = raw ? JSON.parse(raw) : null
    return v && typeof v === 'object' ? (v as Stored) : {}
  } catch {
    return {}
  }
}

function write(id: string, open: boolean): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...read(), [id]: open }))
  } catch {
    /* private window, or site data blocked: the panel still works, it just forgets */
  }
}

export type Badge = { text: string; tone?: 'warn' | 'dim' } | null

export default function AdminSection({
  id,
  title,
  badge = null,
  /** Open this one by default -- a queue passes `true` when it has work waiting. */
  defaultOpen = false,
  /** Buttons, chips, a search box: the panel's own controls, shown only when open. */
  actions,
  children,
  className = '',
}: {
  id: string
  title: string
  badge?: Badge
  defaultOpen?: boolean
  actions?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  // null until this admin has opened or closed it themselves; then it wins.
  const [chosen, setChosen] = useState<boolean | null>(() => {
    const v = read()[id]
    return typeof v === 'boolean' ? v : null
  })
  const open = chosen ?? defaultOpen

  // Reading localStorage during the first render is right for a dashboard
  // that is never prerendered, but a stale value from another tab should not
  // linger: pick up the change.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== KEY) return
      const v = read()[id]
      setChosen(typeof v === 'boolean' ? v : null)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [id])

  const toggle = useCallback(() => {
    const next = !open
    setChosen(next)
    write(id, next)
  }, [id, open])

  const bodyId = `admin-section-${id}`

  return (
    <section className={`panel mt-3 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-4">
        {/* h3: the dashboard's group headings ("Waiting for you") are the h2s. */}
        <h3 className="min-w-0">
          <button
            type="button"
            onClick={toggle}
            aria-expanded={open}
            aria-controls={bodyId}
            className="mono flex items-center gap-2.5 text-[11px] uppercase tracking-[0.12em] text-ink-faint transition-colors hover:text-ink"
          >
            <span
              aria-hidden="true"
              className={`inline-block text-[9px] leading-none transition-transform ${open ? 'rotate-0' : '-rotate-90'}`}
            >
              ▾
            </span>
            <span className="truncate">{title}</span>
            {badge && (
              <span
                className={
                  badge.tone === 'warn'
                    ? 'border border-[color:var(--color-warn)] px-2 py-0.5 text-warn'
                    : 'text-ink-dim'
                }
              >
                {badge.text}
              </span>
            )}
          </button>
        </h3>
        {open && actions}
      </div>
      <div id={bodyId} hidden={!open} className="px-5 pb-5">
        {children}
      </div>
    </section>
  )
}
