import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { LOGO_BUCKET, logoUrl, refreshLogos, shrinkLogo, useLogo } from '../lib/logos'
import { tapError, tapSuccess } from '../lib/haptics'
import { useT } from '../lib/i18n'

type LogoReview = {
  airline_uid: string
  path: string
  status: 'pending' | 'rejected' | 'approved'
  submitted_at: string
  decided_at: string | null
  decision_note: string | null
}

/**
 * The logo of an airline the signed-in member has claimed
 * (68_airline_logos.sql): upload one to replace the two-letter mark, see
 * whether it is still waiting for an admin, or take it down again. Every logo
 * is reviewed before it shows -- a picture cannot go through the word filter.
 */
export default function AirlineLogoUpload({ airlineUid, code }: { airlineUid: string; code: string | null }) {
  const t = useT()
  const live = useLogo(airlineUid)
  const [review, setReview] = useState<LogoReview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    const { data } = await supabase.rpc('my_logo_reviews')
    const mine = ((data as LogoReview[]) ?? []).find((r) => r.airline_uid === airlineUid) ?? null
    setReview(mine)
  }, [airlineUid])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview)
  }, [preview])

  const upload = async (file: File) => {
    setBusy(true)
    setError(null)
    let path: string | null = null
    try {
      const blob = await shrinkLogo(file)
      const ext = blob.type === 'image/png' ? 'png' : 'webp'
      path = `${airlineUid}/${crypto.randomUUID()}.${ext}`
      const up = await supabase.storage.from(LOGO_BUCKET).upload(path, blob, {
        contentType: blob.type,
        cacheControl: '31536000',
        upsert: false,
      })
      if (up.error) throw new Error(up.error.message)
      const { error: e } = await supabase.rpc('submit_airline_logo', { p_airline_uid: airlineUid, p_path: path })
      if (e) throw new Error(e.message)
      setPreview(URL.createObjectURL(blob))
      tapSuccess()
      await load()
    } catch (e) {
      tapError()
      if (path) void supabase.storage.from(LOGO_BUCKET).remove([path])
      setError(e instanceof Error ? e.message : t('That could not be uploaded.'))
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  const remove = async () => {
    setBusy(true)
    setError(null)
    const { data, error: e } = await supabase.rpc('remove_airline_logo', { p_airline_uid: airlineUid })
    if (e) {
      setError(e.message)
    } else {
      const gone = [data as string | null, review?.status === 'pending' ? review.path : null].filter(Boolean) as string[]
      if (gone.length) void supabase.storage.from(LOGO_BUCKET).remove(gone)
      setPreview(null)
      refreshLogos()
      await load()
    }
    setBusy(false)
  }

  const waiting = review?.status === 'pending'
  const shown = waiting ? (preview ?? logoUrl(review.path)) : live

  return (
    <div className="mt-3 flex flex-wrap items-center gap-4">
      <div
        className={shown ? 'mark mark-logo' : 'mark'}
        style={{
          width: 52,
          height: 52,
          borderRadius: 9,
          ...(shown ? {} : { background: 'var(--color-surface-2)', color: 'var(--color-ink-faint)', fontSize: 18 }),
          opacity: waiting ? 0.75 : 1,
        }}
      >
        {shown ? <img src={shown} alt="" /> : (code ?? '··').slice(0, 2)}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <label className={`mono cursor-pointer text-[11px] uppercase tracking-[0.14em] text-cyan hover:text-ink ${busy ? 'pointer-events-none opacity-50' : ''}`}>
            {busy ? t('Uploading…') : live || waiting ? t('Replace logo') : t('Upload logo')}
            <input
              ref={input}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void upload(f)
              }}
            />
          </label>
          {(live || waiting) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void remove()}
              className="mono text-[11px] uppercase tracking-[0.14em] text-ink-faint hover:text-danger"
            >
              {t('Remove logo')}
            </button>
          )}
        </div>
        <p className="mt-1 text-[12px] text-ink-faint">
          {waiting
            ? t('Your logo is waiting for an admin to approve it. Until then the site shows your current mark.')
            : review?.status === 'rejected'
              ? `${t('An admin turned down your last logo.')}${review.decision_note ? ` ${review.decision_note}` : ''}`
              : t('PNG, JPEG or WebP. Square works best; a transparent background looks best of all. Every logo is checked by an admin before it shows.')}
        </p>
        {error && <p className="mt-1 text-[12px] text-danger">{error}</p>}
      </div>
    </div>
  )
}
