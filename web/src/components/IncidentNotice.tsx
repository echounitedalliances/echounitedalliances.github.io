import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import Modal from './Modal'
import { latestIncident, type Incident } from '../lib/discordNews'
import { useT } from '../lib/i18n'

const SEEN = 'eua-incident-seen'

/**
 * Experimental, December 2026: when a member airline reports an accident in
 * #airlines-news, the homepage says so for a day -- the way an airline's own
 * site would. One line on what happened and where, never how many people
 * were hurt; for anything more, the airline. Shown once per incident.
 */
export default function IncidentNotice() {
  const t = useT()
  const [incident, setIncident] = useState<Incident | null>(null)

  useEffect(() => {
    let dead = false
    void latestIncident().then((i) => {
      if (dead || !i) return
      try {
        if (localStorage.getItem(SEEN) === i.storyId) return
      } catch {
        /* show it */
      }
      // After the welcome animation and any other notice, never on top of
      // them: one dialog at a time.
      const busy = () => document.querySelector('.welcome, [role="dialog"]')
      const timer = window.setInterval(() => {
        if (dead) return window.clearInterval(timer)
        if (!busy()) {
          window.clearInterval(timer)
          setIncident(i)
        }
      }, 400)
    })
    return () => {
      dead = true
    }
  }, [])

  if (!incident) return null
  const close = () => {
    try {
      localStorage.setItem(SEEN, incident.storyId)
    } catch {
      /* it will show again next visit */
    }
    setIncident(null)
  }

  return (
    <Modal title={t('Incident report')} onClose={close}>
      <div className="border-l-2 border-danger pl-4">
        <p className="text-ink">{incident.note}</p>
        <p className="mt-3 text-sm text-ink-dim">
          {incident.airline
            ? t('For more information, contact {airline}.', { airline: incident.airline })
            : t('For more information, contact the airline.')}
        </p>
      </div>
      <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
        <button type="button" onClick={close} className="btn btn-primary">
          {t('Understood')}
        </button>
        <Link to="/news" onClick={close} className="mono text-[11px] uppercase tracking-[0.14em] text-cyan">
          {t('Newsroom')} →
        </Link>
      </div>
    </Modal>
  )
}
