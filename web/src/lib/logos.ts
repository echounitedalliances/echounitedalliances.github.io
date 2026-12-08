import { useEffect, useState } from 'react'
import { isConfigured, supabase } from './supabase'

/**
 * Airline logos uploaded by whoever claimed the airline and approved by an
 * admin (68_airline_logos.sql). One small read per visit -- an airline id and
 * a path each -- shared by every card and page that draws an airline's mark.
 */

export const LOGO_BUCKET = 'airline-logos'

let cache: Promise<Map<string, string>> | null = null
const listeners = new Set<() => void>()

export function logoUrl(path: string): string {
  return supabase.storage.from(LOGO_BUCKET).getPublicUrl(path).data.publicUrl
}

export function loadLogos(): Promise<Map<string, string>> {
  if (!isConfigured) return Promise.resolve(new Map())
  if (!cache) {
    cache = (async () => {
      const { data, error } = await supabase.from('airline_logos').select('airline_uid, path')
      if (error) {
        cache = null
        return new Map<string, string>()
      }
      return new Map((data ?? []).map((r: { airline_uid: string; path: string }) => [r.airline_uid, logoUrl(r.path)]))
    })()
  }
  return cache
}

/** Forget what was read, after an owner or admin changes a logo. */
export function refreshLogos() {
  cache = null
  void loadLogos().then(() => listeners.forEach((f) => f()))
}

/** The approved logo's address for this airline, or null while loading and when it has none. */
export function useLogo(uid: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!uid) return
    let live = true
    const read = () => void loadLogos().then((m) => live && setUrl(m.get(uid) ?? null))
    read()
    listeners.add(read)
    return () => {
      live = false
      listeners.delete(read)
    }
  }, [uid])
  return url
}

/**
 * Shrink a picture in the browser before it is uploaded: at most 512 px on its
 * longer side, WebP, transparency kept. A phone photo of several MB becomes a
 * few tens of kB, so Storage holds little and pages load it fast.
 */
export async function shrinkLogo(file: File, max = 512): Promise<Blob> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
    throw new Error('PNG, JPEG or WebP only.')
  }
  if (file.size > 15 * 1024 * 1024) throw new Error('That file is over 15 MB.')
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height))
  const w = Math.max(1, Math.round(bitmap.width * scale))
  const h = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('This browser cannot prepare the picture.')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, 0, 0, w, h)
  bitmap.close?.()
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/webp', 0.9))
  if (blob && blob.type === 'image/webp') return blob
  // Safari before 17 cannot encode WebP: PNG instead.
  const png = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'))
  if (!png) throw new Error('This browser cannot prepare the picture.')
  return png
}
