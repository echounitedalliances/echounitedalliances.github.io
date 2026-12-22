/**
 * Echo 2026 Wrapped: what the year looked like (pages/Wrapped.tsx), and the
 * card on every airline's page (components/AirlineWrapped.tsx).
 *
 * The live figures come from the database. What is written here is the
 * history the database does not keep: it holds only this week's data, so
 * the year's milestones, the airline count each week, and every Airline of
 * the Week pick are taken from the repository's own record (the commits of
 * the weekly loads and of each pick).
 */

export const WRAPPED_YEAR = 2026

/** The year's milestones, oldest first. Dates are ISO; text is translated. */
export const MILESTONES: { date: string; text: string }[] = [
  { date: '2026-03-24', text: 'Echo is founded as Axian Alliance, by three founding members.' },
  { date: '2026-09-05', text: 'echoalliances.com goes up, with Resonance accounts and a live departures board.' },
  { date: '2026-09-08', text: 'The newsroom opens, and the alliance tells its own story.' },
  { date: '2026-09-19', text: 'The site opens to everyone, on the stroke of a countdown.' },
  { date: '2026-10-02', text: 'Eos opens as the ninth division.' },
  { date: '2026-10-19', text: 'Two front doors: Travellers and Members, with Echo Live and Echo Market.' },
  { date: '2026-10-20', text: 'A new look, and the first Airline of the Week on the front page.' },
  { date: '2026-10-22', text: 'The site speaks more languages than English for the first time.' },
  { date: '2026-10-28', text: 'Echo Assistant starts answering questions.' },
  { date: '2026-10-30', text: 'Uzuri opens as the tenth division.' },
  { date: '2026-10-31', text: 'Every division, airline and airport gets a page of its own.' },
  { date: '2026-11-02', text: 'Support and contact open on the site.' },
  { date: '2026-11-23', text: 'Members can claim their airline, and verified Resonants get a badge.' },
  { date: '2026-12-08', text: 'News from the EUA Discord comes to the site.' },
]

/**
 * Airlines in the alliance after each weekly load that recorded a figure,
 * from the load's own commit. The page adds the live count as the last bar.
 */
export const AIRLINE_COUNTS: { date: string; airlines: number }[] = [
  { date: '2026-09-16', airlines: 583 },
  { date: '2026-09-24', airlines: 608 },
  { date: '2026-10-05', airlines: 644 },
  { date: '2026-10-22', airlines: 676 },
  { date: '2026-11-01', airlines: 716 },
  { date: '2026-11-04', airlines: 738 },
  { date: '2026-11-21', airlines: 762 },
  { date: '2026-11-28', airlines: 757 },
  { date: '2026-12-13', airlines: 737 },
]

/** Flights a week in the schedule: at the 16 September load, and at the latest. */
export const FLIGHTS_FROM = { date: '2026-09-16', flights: 346198 }
export const FLIGHTS_TO = { date: '2026-12-13', flights: 552042 }

export type AotwPick = {
  division_code: string
  airline_slug: string
  /** As it was when picked; the page shows the live name when it has one. */
  name: string
  livery: string | null
  aircraft: string
}

/** Every Airline of the Week of the year, in order. */
export const AOTW_2026: AotwPick[] = [
  { division_code: 'eos', airline_slug: 'ostrander', name: 'Ostrander', livery: 'brand/liveries/ostrander-a350.webp', aircraft: 'Airbus A350' },
  { division_code: 'aura', airline_slug: 'flynarita_express', name: 'FlyNarita Express', livery: 'brand/liveries/flynarita-express-a321neo.webp', aircraft: 'Airbus A321neo' },
  { division_code: 'aegis', airline_slug: 'tsuki_airways', name: 'Tsuki Airways', livery: 'brand/liveries/tsuki-airways-787.webp', aircraft: 'Boeing 787 Dreamliner' },
  { division_code: 'rhea', airline_slug: 'starborne_pacific', name: 'StarBorne Pacific', livery: 'brand/liveries/starborne-pacific-a350.webp', aircraft: 'Airbus A350-1000' },
  { division_code: 'uzuri', airline_slug: 'altura', name: 'Altura', livery: 'brand/liveries/altura-a380.webp', aircraft: 'Airbus A380-800' },
  { division_code: 'proxima', airline_slug: 'formosa', name: 'Formosa', livery: 'brand/liveries/formosa-a350.webp', aircraft: 'Airbus A350-1000' },
  { division_code: 'uzuri', airline_slug: 'eastwind_air', name: 'Eastwind Air', livery: 'brand/liveries/eastwind-air-a320neo.webp', aircraft: 'Airbus A320neo' },
  { division_code: 'uzuri', airline_slug: 'astara', name: 'ASTARA', livery: 'brand/liveries/astara-a319.webp', aircraft: 'Airbus A319-100' },
  { division_code: 'rhea', airline_slug: 'western_america', name: 'Western America', livery: 'brand/liveries/western-america-787.webp', aircraft: 'Boeing 787 Dreamliner' },
  { division_code: 'uzuri', airline_slug: 'aviata_airlines', name: 'AVIATA Airlines', livery: 'brand/liveries/aviata-airlines-a350-1000.webp', aircraft: 'Airbus A350-1000' },
]

/** Which pick (1-based) an airline was, if it was one. */
export function aotwNumber(division_code: string, airline_slug: string): number | null {
  const i = AOTW_2026.findIndex((p) => p.division_code === division_code && p.airline_slug === airline_slug)
  return i < 0 ? null : i + 1
}
