import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { latestIncident, type Incident } from '../lib/discordNews'
import { useT } from '../lib/i18n'

const SEEN = 'eua-incident-seen'

/**
 * Experimental, December 2026: when a member airline reports an accident in
 * #airlines-news, the top strip says so for a day -- one line, folded, the
 * way the travel advisory bar does it. Open, it says what happened and
 * where, never how many people were hurt; for anything more, the airline.
 * Closing it hides that incident on this browser.
 */
export default function IncidentNotice() {
  const t = useT()
  const [incident, setIncident] = useState<Incident | null>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let dead = false
    void latestIncident().then((i) => {
      if (dead || !i) return
      try {
        if (localStorage.getItem(SEEN) === i.storyId) return
      } catch {
        /* show it */
      }
      setIncident(i)
    })
    return () => {
      dead = true
    }
  }, [])

  if (!incident) return null
  const dismiss = () => {
    try {
      localStorage.setItem(SEEN, incident.storyId)
    } catch {
      /* it shows again next visit */
    }
    setIncident(null)
  }

  return (
    <div className="advisory-bar">
      <div className="relative mx-auto max-w-[1180px] px-4 pr-10 sm:px-5 sm:pr-10">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="incident-detail"
          className="flex w-full items-center gap-2.5 py-2 text-left"
        >
          <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-danger" />
          <span className="eyebrow shrink-0 text-danger">{t('Incident report')}</span>
          <span className="min-w-0 flex-1 truncate text-[12px] text-ink-dim sm:text-[13px]">{incident.headline}</span>
          <span className="mono shrink-0 text-[10px] uppercase tracking-[0.14em] text-ink-faint">
            {open ? t('Less') : t('More')}
          </span>
        </button>
        <button
          type="button"
          onClick={dismiss}
          aria-label={t('Close')}
          className="absolute right-3 top-1.5 px-1.5 py-0.5 text-[13px] leading-none text-ink-faint transition-colors hover:text-ink"
        >
          ×
        </button>
        <div id="incident-detail" hidden={!open} className="pb-4 pl-4">
          <div className="border-l-2 border-danger pl-4">
            <p className="mb-2 text-[13px] leading-relaxed text-ink">{incident.note}</p>
            <p className="text-[12px] text-ink-dim">
              {incident.airline
                ? t('For more information, contact {airline}.', { airline: incident.airline })
                : t('For more information, contact the airline.')}{' '}
              <Link to="/news" className="text-cyan underline underline-offset-2">
                {t('Newsroom')} →
              </Link>
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
