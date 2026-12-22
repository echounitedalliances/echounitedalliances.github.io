import {
  AIRLINE_WRAPPED_2026,
  CHRISTMAS_COUNTDOWN,
  CHRISTMAS_THEME,
  CHRISTMAS_TOUCHES,
  SANTA_TRACKER,
  WRAPPED_2026,
  type Seasonal,
} from './site'
import { applyPreviewCodeFromUrl, hasPreviewAccess } from './preview'

/**
 * Which of the seasonal pieces this visitor sees (the switches are in
 * lib/site.ts). 'preview' means only a browser that holds the sneak-peek
 * code (lib/preview.ts).
 *
 * The code is taken from the URL here, once, when the app first loads --
 * before anything renders and before the router reads the address -- so
 * every piece agrees from the first paint, on whichever page the link
 * points at. Nothing about it changes during a visit, so these are plain
 * constants rather than hooks.
 */
const peek = typeof window !== 'undefined' && (applyPreviewCodeFromUrl() || hasPreviewAccess())

const shown = (s: Seasonal) => s === 'on' || (s === 'preview' && peek)

export const CHRISTMAS_ON = shown(CHRISTMAS_THEME)
export const TOUCHES_ON = shown(CHRISTMAS_TOUCHES)
export const COUNTDOWN_ON = shown(CHRISTMAS_COUNTDOWN)
export const WRAPPED_ON = shown(WRAPPED_2026)
export const AIRLINE_WRAPPED_ON = shown(AIRLINE_WRAPPED_2026)
export const SANTA_ON = shown(SANTA_TRACKER)
