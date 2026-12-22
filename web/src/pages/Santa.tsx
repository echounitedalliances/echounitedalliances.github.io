import { SANTA_ON } from '../lib/seasonal'
import { usePageTitle } from '../lib/pageMeta'
import { rich, useT } from '../lib/i18n'
import NotFound from './NotFound'

/**
 * Track Santa, at /santa (SANTA_TRACKER in lib/site.ts).
 *
 * Both pieces are NORAD Tracks Santa's own embeds, offered for other sites
 * to show, and credited as theirs: the countdown to take-off, and the map
 * that follows him live on Christmas Eve. They are drawn at their own
 * proportions and shrink to fit a phone.
 */
const ORIGIN = 'https://www.noradsanta.org'

export default function Santa() {
  const t = useT()
  usePageTitle(SANTA_ON ? t('Track Santa') : null)
  if (!SANTA_ON) return <NotFound />

  return (
    <div className="mx-auto max-w-[1180px] px-4 py-8 sm:px-5 sm:py-14">
      <p className="eyebrow text-cyan">{t('Christmas Eve')}</p>
      <h1 className="display mt-3 text-[clamp(40px,7vw,88px)]">
        {rich(t('Track {santa}'), { santa: <span className="serif">{t('Santa')}</span> })}
      </h1>
      <p className="mt-5 max-w-[62ch] text-lg text-ink-dim">
        {t("NORAD Tracks Santa follows Santa's flight around the world every Christmas Eve. The countdown runs until he takes off, and the map follows him live from 24 December.")}
      </p>

      <div className="mt-10 grid items-start gap-8 lg:grid-cols-[400px_1fr]">
        <section>
          <h2 className="eyebrow mb-3 text-ink-faint">{t('Until Santa takes off')}</h2>
          <div className="santa-frame" style={{ maxWidth: 400, aspectRatio: '400 / 232' }}>
            <iframe src={`${ORIGIN}/countdownClock.html`} title="NTS Countdown Clock" loading="lazy" />
          </div>
        </section>
        <section>
          <h2 className="eyebrow mb-3 text-ink-faint">{t('Live tracker')}</h2>
          <div className="santa-frame" style={{ maxWidth: 680, aspectRatio: '680 / 515' }}>
            <iframe
              src={`${ORIGIN}/embed.html`}
              title="NTS Tracking Map"
              allowFullScreen
              {...{ mozallowfullscreen: 'true', webkitallowfullscreen: 'true' }}
            />
          </div>
        </section>
      </div>

      <p className="mt-8 text-[13px] text-ink-faint">
        {rich(t('The countdown and the tracker are from {link}, embedded as they offer them.'), {
          link: (
            <a href={ORIGIN} target="_blank" rel="noopener noreferrer" className="text-ink-dim underline hover:text-ink">
              NORAD Tracks Santa
            </a>
          ),
        })}
      </p>
    </div>
  )
}
