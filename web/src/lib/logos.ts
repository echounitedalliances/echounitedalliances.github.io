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
 * The part of a picture that is the logo: plain margins of the corner colour
 * (or of transparency) trimmed away, with a thin edge kept. Eastwind Air's
 * first logo was a wordmark in the middle of a white square, three quarters
 * margin, and in a 62 px tile it came out a few pixels high.
 */
function contentBox(bitmap: ImageBitmap): { x: number; y: number; w: number; h: number } {
  const whole = { x: 0, y: 0, w: bitmap.width, h: bitmap.height }
  // Measured on a copy at most 1,024 px across: plenty to find the edges.
  const k = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height))
  const sw = Math.max(1, Math.round(bitmap.width * k))
  const sh = Math.max(1, Math.round(bitmap.height * k))
  const probe = document.createElement('canvas')
  probe.width = sw
  probe.height = sh
  const pc = probe.getContext('2d', { willReadFrequently: true })
  if (!pc) return whole
  pc.drawImage(bitmap, 0, 0, sw, sh)
  const px = pc.getImageData(0, 0, sw, sh).data
  const at = (x: number, y: number) => (y * sw + x) * 4
  // The background is whatever the top-left corner is.
  const c = at(0, 0)
  const [br, bg, bb, ba] = [px[c], px[c + 1], px[c + 2], px[c + 3]]
  const isBackground = (i: number) =>
    ba < 16
      ? px[i + 3] < 16
      : px[i + 3] >= 16 && Math.abs(px[i] - br) + Math.abs(px[i + 1] - bg) + Math.abs(px[i + 2] - bb) < 36
  let x0 = sw, y0 = sh, x1 = -1, y1 = -1
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      if (isBackground(at(x, y))) continue
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
  }
  if (x1 < 0) return whole // nothing but background: leave it to the admin
  // A thin edge of background around the logo, 3% of its longer side.
  const edge = Math.round(Math.max(x1 - x0 + 1, y1 - y0 + 1) * 0.03)
  x0 = Math.max(0, x0 - edge)
  y0 = Math.max(0, y0 - edge)
  x1 = Math.min(sw - 1, x1 + edge)
  y1 = Math.min(sh - 1, y1 + edge)
  const box = { x: x0 / k, y: y0 / k, w: (x1 - x0 + 1) / k, h: (y1 - y0 + 1) / k }
  // Not worth it for a sliver of margin.
  return box.w * box.h > 0.92 * bitmap.width * bitmap.height ? whole : box
}

/** A picture ready to frame: its plain margins trimmed, at most 2,048 px across. */
export type LogoSource = { canvas: HTMLCanvasElement; w: number; h: number; url: string }

/** Where the picture sits in the square: its top-left corner and its scale, in units of the square's side. */
export type LogoFrame = { x: number; y: number; scale: number }

/**
 * Read an uploaded picture and trim it, for the framing step
 * (components/LogoCropper.tsx). Nothing leaves the browser here.
 */
export async function readLogo(file: File): Promise<LogoSource> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
    throw new Error('PNG, JPEG or WebP only.')
  }
  if (file.size > 15 * 1024 * 1024) throw new Error('That file is over 15 MB.')
  const bitmap = await createImageBitmap(file)
  const box = contentBox(bitmap)
  const k = Math.min(1, 2048 / Math.max(box.w, box.h))
  const w = Math.max(1, Math.round(box.w * k))
  const h = Math.max(1, Math.round(box.h * k))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('This browser cannot prepare the picture.')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, box.x, box.y, box.w, box.h, 0, 0, w, h)
  bitmap.close?.()
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'))
  if (!blob) throw new Error('This browser cannot prepare the picture.')
  return { canvas, w, h, url: URL.createObjectURL(blob) }
}

/** The frame a picture starts in: whole, centred, with a little room around it. */
export function fitFrame(src: Pick<LogoSource, 'w' | 'h'>): LogoFrame {
  const scale = 0.9 / Math.max(src.w, src.h)
  return { scale, x: (1 - src.w * scale) / 2, y: (1 - src.h * scale) / 2 }
}

/**
 * The square as framed, 512 by 512, WebP (PNG where the browser cannot write
 * WebP). Whatever the picture does not cover stays transparent, and the site
 * shows a logo on a light tile, so an uncovered edge reads as that tile.
 */
export async function renderLogo(src: LogoSource, f: LogoFrame, size = 512): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('This browser cannot prepare the picture.')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src.canvas, f.x * size, f.y * size, src.w * f.scale * size, src.h * f.scale * size)
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/webp', 0.92))
  if (blob && blob.type === 'image/webp') return blob
  // Safari before 17 cannot encode WebP: PNG instead.
  const png = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'))
  if (!png) throw new Error('This browser cannot prepare the picture.')
  return png
}
