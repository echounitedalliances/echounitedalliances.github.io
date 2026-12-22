/**
 * Site-wide copy and links that are not in the database.
 *
 * Edit this file to change the join links. Everything here is public.
 */

/**
 * Pre-launch lock.
 *
 * Set to an ISO timestamp, App.tsx renders MaintenanceLock and nothing else
 * -- no routes, no data fetching, no sign-in -- with a live countdown to
 * that moment, and switches over to the real site on its own the instant it
 * passes, in every tab already open as well as any new visit. Set to null,
 * the site is open as normal.
 *
 * Because the switch has to happen live, without a rebuild, the real app
 * has to ship in the bundle the whole time the lock is up rather than being
 * tree-shaken out of it the way a static true/false could manage -- there
 * is no way to make code appear in an already-downloaded bundle later.
 *
 * This is a front-end gate only: it touches no data, and nobody's account,
 * booking, or admin application is affected while it is on. To end the lock
 * early, set this to null, rebuild (npm --prefix web run build), and
 * publish; left alone, it lifts itself at the timestamp below.
 */
export const MAINTENANCE_LOCK_UNTIL: string | null = '2026-09-19T23:00:00+07:00'

/**
 * Down for maintenance, with no end time to count down to.
 *
 * True, App.tsx renders MaintenanceLock with no countdown, saying Echo is
 * fixing an issue -- the same front-end-only gate as MAINTENANCE_LOCK_UNTIL,
 * for when something broke and nobody knows yet how long the fix takes. It
 * does not lift itself: set it back to false, rebuild and publish. While it
 * is true it wins over MAINTENANCE_LOCK_UNTIL.
 */
export const MAINTENANCE_DOWN: boolean = false

/**
 * The Christmas look: snow, a string of lights along the top, and festive
 * heading colours (components/Christmas.tsx). 'preview' shows it only in a
 * browser that has visited once with the preview code (lib/preview.ts),
 * the sneak peek; 'on' shows it to everyone; 'off' to nobody.
 * The countdown, the small touches and both Wrappeds below have a switch each.
 */
export const CHRISTMAS_THEME: Seasonal = 'on'

/** Each of these takes the same three values as CHRISTMAS_THEME. */
export type Seasonal = 'off' | 'preview' | 'on'

/** The small touches: a Santa hat on the wing, a sleigh crossing the top of
 *  the page once a visit, a snowdrift on the footer, and a blizzard for
 *  anyone who types "snow" or "hohoho" (components/Christmas.tsx). */
export const CHRISTMAS_TOUCHES: Seasonal = 'on'

/** The countdown to Christmas, then to New Year, in the Travellers / Members
 *  strip. It switches itself off after 1 January. */
export const CHRISTMAS_COUNTDOWN: Seasonal = 'on'

/** Echo 2026 Wrapped, the year in review at /wrapped (pages/Wrapped.tsx). */
export const WRAPPED_2026: Seasonal = 'on'

/** Each airline's own 2026 Wrapped card, on its page (components/AirlineWrapped.tsx). */
export const AIRLINE_WRAPPED_2026: Seasonal = 'on'

/** The Santa tracker tab: NORAD Tracks Santa's own countdown and live map,
 *  embedded at /santa (pages/Santa.tsx), with a "Track Santa" tab in the bar. */
export const SANTA_TRACKER: Seasonal = 'preview'

export const SITE = {
  /**
   * The Discord invite. This is the whole point of the join panel: the
   * expected path is outsider -> website -> Discord.
   *
   * Check in Discord that this invite is set to never expire and has no use
   * limit. A default invite dies after seven days, and it would take the
   * site's main call to action with it.
   */
  discordInvite: 'https://discord.gg/E6ZccFNWnd',

  /**
   * The source. The privacy page tells people every claim on it can be
   * checked, which is only true if it says where to look.
   */
  repoUrl: 'https://github.com/echounitedalliances/echounitedalliances.github.io',

  /** Where applications actually happen, stated plainly. */
  joinRequirement:
    'Every division of Echo requires an application in two places: in The Airline Simulator itself, and with Echo United Alliances on the Discord server. Both steps are needed: an in-game request alone will not be actioned, and neither will an alliance application without the in-game request.',

  joinSteps: [
    {
      title: 'Apply in the game',
      body: 'Open The Airline Simulator, find the division you want in the alliance browser, and send an application from your airline.',
    },
    {
      title: 'Apply with EUA on Discord',
      body: 'Post your application on the Discord server, or use the form on this page instead. Either way it reaches a division lead, who matches it to your in-game request.',
    },
    {
      title: 'Wait for a division lead',
      body: 'Divisions are run separately and review at their own pace. Every application is read by hand, in every division, so allow a little time.',
    },
  ],
} as const

/**
 * Badges on the division cards.
 *
 * Group policy rather than game data, which is why it lives here and not in
 * the database: the divisions table is rebuilt from the game exports, and a
 * rebuild would wipe anything written into it by hand. The running order is
 * policy too, but that one has to be in the database -- every page that lists
 * divisions sorts by sort_order -- and it is set by
 * database/sql/16_division_policy.sql.
 */
export const DIVISION_NOTES: Record<string, string> = {
  kyra: 'Main Alliance',
  elysium: 'Realism Alliance',
}

/**
 * A division announced but not yet open, shown after the real ones as a
 * faded tile with no link (DivisionTile.tsx, ComingSoonTile). Set to null
 * once it opens and appears in the database. Since 28 November 2026: the
 * eleventh, in Qatar Airways maroon.
 */
export const UPCOMING_DIVISION: { color: string } | null = { color: '#5C0632' }

export const discordConfigured = !SITE.discordInvite.includes('REPLACE-ME')

/**
 * The game itself, for the "What is The Airline Simulator?" section
 * (components/GameIntro.tsx). The store links are the developer's own
 * redirects, as their website uses them, so they keep working if a store
 * listing moves. The figures are theirs too, as their site states them.
 */
export const GAME = {
  name: 'The Airline Simulator',
  website: 'https://airline-simulator.com',
  ios: 'https://link.airline-simulator.com/ios',
  android: 'https://link.airline-simulator.com/android',
} as const

/**
 * In-game phone screenshots for the GameIntro phone frame, paths under
 * public/. Empty, the section simply has no picture.
 */
export const GAME_SCREENSHOTS: string[] = []

/** The alliance's own accounts, shown in the footer and named to search engines. */
export const SOCIALS = [
  { id: 'youtube', name: 'YouTube', url: 'https://www.youtube.com/@eccchoforlife' },
  { id: 'tiktok', name: 'TikTok', url: 'https://www.tiktok.com/@eccchoforlife' },
  { id: 'instagram', name: 'Instagram', url: 'https://www.instagram.com/eccchoforlife/' },
  { id: 'reddit', name: 'Reddit', url: 'https://www.reddit.com/user/echo__alliances/' },
] as const
