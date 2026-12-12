/**
 * Travel advisories: the pop-up on the home page, and the banner above the
 * top bar once it has been read.
 *
 * This is a hand-edited constant rather than a table, deliberately: an
 * advisory is written once, by a person, in response to something happening,
 * and it needs to reach travellers in the time it takes to deploy — not wait
 * on a migration. There is normally nothing in here.
 *
 * To retire one, delete its entry — the banner goes with it. To publish a new
 * one, add an entry with a NEW id. Dismissal is remembered per id, so reusing
 * an old id leaves the pop-up hidden from everyone who dismissed the previous
 * advisory; and when the news itself changes materially, a new id is how you
 * put it back in front of people who had already read the old version.
 *
 * One at a time is the expected case. The banner shows the first entry.
 */
export type Advisory = {
  /** Stable and unique. Changing it re-shows the pop-up to everyone. */
  id: string
  title: string
  /** One line, for the collapsed banner. Should stand alone. */
  headline: string
  /** Each string is its own paragraph, for the pop-up and expanded banner. */
  body: string[]
  /** Shown under the text, quieter than the body. */
  footnote?: string
  /** The banner's label. Defaults to "Advisory", which is for travel news. */
  label?: string
  /**
   * The banner stays: no close button, and it shows from the first page a
   * visitor opens. For a notice people must not be able to miss -- not for a
   * disruption, which a reader should be allowed to put down.
   */
  permanent?: boolean
  /**
   * The pop-up opens on whichever page a visitor lands on first, not only the
   * home page. Somebody following a link straight to a carrier never sees the
   * home page, and for a warning that is exactly the visitor it is for.
   */
  everyPage?: boolean
}

export const ADVISORIES: Advisory[] = [
  {
    // 12 December 2026. Remove the entry when it is no longer needed.
    id: 'echo-wizman-not-affiliated',
    label: 'Notice',
    title: '“Echo Wizman” is not part of Echo',
    headline: '“Echo Wizman”, led by Ilulissat Air, is not affiliated with Echo United Alliances.',
    body: [
      'An alliance called “Echo Wizman” has appeared in The Airline Simulator, presenting itself as an Echo division. It is not one of ours. It is led by Ilulissat Air and has no connection to Echo United Alliances.',
      'Echo has ten divisions: Aegis, Aura, Elion, Elysium, Eos, Kyra, Lior, Rhea, Uzuri and Vilis. Every one of them is on our Divisions page, and you join them through our Discord.',
      'If you are invited to join “Echo Wizman”, or anything else using the Echo name that is not on that list, it is not us.',
    ],
    footnote: 'Unsure about an alliance? Ask an Echo admin in our Discord.',
    permanent: true,
    everyPage: true,
  },
]

/** The advisory currently running, if any. */
export function currentAdvisory(): Advisory | undefined {
  return ADVISORIES[0]
}

const KEY = 'echo.advisory.dismissed'

/**
 * The banner has to know the moment the pop-up is dismissed, and it lives in
 * the app shell rather than under the page that owns the pop-up. An event is
 * cheaper than threading state through the whole tree for one boolean.
 */
export const ADVISORY_DISMISSED = 'echo:advisory-dismissed'

export function dismissedIds(): string[] {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as string[]) : []
  } catch {
    // Private windows, cleared site data, storage blocked outright: the
    // honest fallback is to show the advisory, not to hide it.
    return []
  }
}

export function isDismissed(id: string): boolean {
  return dismissedIds().includes(id)
}

/**
 * The banner, dismissed for good.
 *
 * The pop-up and the banner are two separate acts. Closing the pop-up means "I
 * have read this"; the banner then keeps the notice one click away, which was
 * deliberate — a live disruption should not vanish because somebody clicked
 * once. But with no close on it at all there was no way to put it down, which
 * read as a bug rather than as a decision, and people were right to call it
 * one. Both are stored, so an advisory with a NEW id still arrives in full.
 */
const BANNER_KEY = 'echo.advisory.banner.dismissed'

export function bannerDismissedIds(): string[] {
  try {
    const raw = localStorage.getItem(BANNER_KEY)
    return raw ? (JSON.parse(raw) as string[]) : []
  } catch {
    return []
  }
}

export function isBannerDismissed(id: string): boolean {
  return bannerDismissedIds().includes(id)
}

export function dismissBanner(id: string): void {
  try {
    localStorage.setItem(BANNER_KEY, JSON.stringify([...bannerDismissedIds(), id]))
  } catch {
    /* not remembering it is not a reason to refuse to close it */
  }
  window.dispatchEvent(new Event(ADVISORY_DISMISSED))
}

export function dismiss(id: string): void {
  try {
    localStorage.setItem(KEY, JSON.stringify([...dismissedIds(), id]))
  } catch {
    // Not being able to remember the dismissal is not a reason to fail to
    // close it. It will simply come back next visit.
  }
  window.dispatchEvent(new Event(ADVISORY_DISMISSED))
}
