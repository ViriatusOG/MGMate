import type { DailyStat } from '@/services/vehicleApi'
import type { StatsFigures, StatsTrip } from '@/utils/statsExplorer'

/**
 * What a period's own trips, charges and readings have to say, for the statistics page to put in
 * a sentence. Each finding is left out when there is too little behind it to be believed.
 */

/** What a trip's consumption is set against. */
export type StatsFactor = 'temperature' | 'speed' | 'length'

const FACTOR_VALUE: Record<StatsFactor, (trip: StatsTrip) => number | null> = {
  temperature: (trip) => trip.temperature,
  speed: (trip) => trip.speedKmh,
  length: (trip) => trip.km,
}

/** A trip as a dot: where it stands on the factor (°C, km/h or km) and what it used per distance. */
export interface FactorDot {
  trip: StatsTrip
  x: number
  rate: number
}

// Below this a trip's consumption is mostly the climate warming up, not the driving.
const MIN_TRIP_KM = 2
// Outside these a figure is a counter that did not match the trip, not a real consumption.
const PLAUSIBLE = { electric: { min: 60, max: 600 }, fuel: { min: 1, max: 40 } }
/** Fewer dots than this say nothing about what is typical. */
export const MIN_DOTS = 8

/** The trips with both a believable consumption and the factor, by the factor. */
export function factorDots(
  trips: readonly StatsTrip[],
  factor: StatsFactor,
  onFuel: boolean,
): FactorDot[] {
  const { min, max } = onFuel ? PLAUSIBLE.fuel : PLAUSIBLE.electric
  return trips
    .flatMap((trip) => {
      const x = FACTOR_VALUE[factor](trip)
      const { rate, km } = trip
      if (x === null || rate === null || km < MIN_TRIP_KM || rate < min || rate > max) return []
      if (factor === 'speed' && x <= 0) return []
      return [{ trip, x, rate }]
    })
    .sort((a, b) => a.x - b.x)
}

export interface CurvePoint {
  x: number
  rate: number
}

// Consumption over a group of trips weighs each by its distance, as the car's own average does.
function rateOver(trips: readonly { rate: number | null; km: number }[]): number | null {
  let weight = 0
  let km = 0
  for (const trip of trips) {
    if (trip.rate === null) continue
    weight += trip.rate * trip.km
    km += trip.km
  }
  return km > 0 ? weight / km : null
}

/**
 * The typical consumption along the factor: the dots in order, split into up to six equal groups,
 * each at its average. A straight line would miss that the cold costs more the colder it gets.
 */
export function typicalCurve(dots: readonly FactorDot[]): CurvePoint[] {
  if (dots.length < MIN_DOTS) return []
  const groups = Math.max(2, Math.min(6, Math.floor(dots.length / 22) + 1))
  return Array.from({ length: groups }, (_, i) => {
    const group = dots.slice(
      Math.floor((i * dots.length) / groups),
      Math.floor(((i + 1) * dots.length) / groups),
    )
    return {
      x: group.reduce((sum, dot) => sum + dot.x, 0) / group.length,
      rate: rateOver(group.map((dot) => ({ rate: dot.rate, km: dot.trip.km })))!,
    }
  })
}

/** The curve's value at `x`, level beyond its ends; null without a curve. */
export function valueAt(curve: readonly CurvePoint[], x: number): number | null {
  if (!curve.length) return null
  if (x <= curve[0]!.x) return curve[0]!.rate
  for (let i = 1; i < curve.length; i++) {
    const a = curve[i - 1]!
    const b = curve[i]!
    if (x <= b.x)
      return b.x === a.x ? b.rate : a.rate + ((b.rate - a.rate) * (x - a.x)) / (b.x - a.x)
  }
  return curve[curve.length - 1]!.rate
}

export interface ColdFinding {
  id: 'cold'
  cold: CurvePoint
  mild: CurvePoint
}
export interface ShortTripsFinding {
  id: 'shortTrips'
  count: number
  /** How much more they use per distance than the longer local trips, as a fraction. */
  extra: number
}
export interface PublicChargingFinding {
  id: 'publicCharging'
  costShare: number
  energyShare: number
}
export interface BusiestDayFinding {
  id: 'busiestDay'
  weekday: number
  share: number
}
export type TyrePosition = 'frontLeft' | 'frontRight' | 'rearLeft' | 'rearRight'
export interface TyreFinding {
  id: 'tyre'
  position: TyrePosition
  /** How much faster than the other three it goes down, in bar a week. */
  barPerWeek: number
}
export type StatsFinding =
  ColdFinding | ShortTripsFinding | PublicChargingFinding | BusiestDayFinding | TyreFinding

// Differences smaller than these are as likely chance as anything to act on.
const MIN_COLD_EXTRA = 0.03
const MIN_COLD_DEGREES = 3
const MIN_SHORT_EXTRA = 0.03
const MIN_GROUP = 4
// Faster than this a trip is a motorway drive, which uses more for a reason of its own.
const LOCAL_SPEED_KMH = 72

export function coldFinding(trips: readonly StatsTrip[], onFuel: boolean): ColdFinding | null {
  const curve = typicalCurve(factorDots(trips, 'temperature', onFuel))
  const cold = curve[0]
  const mild = curve[curve.length - 1]
  if (!cold || !mild || mild.x - cold.x < MIN_COLD_DEGREES) return null
  return cold.rate / mild.rate - 1 >= MIN_COLD_EXTRA ? { id: 'cold', cold, mild } : null
}

export function shortTripsFinding(
  trips: readonly StatsTrip[],
  shortKm: number,
): ShortTripsFinding | null {
  const known = trips.filter((trip) => trip.rate !== null)
  const short = known.filter((trip) => trip.km < shortKm)
  const local = known.filter(
    (trip) => trip.km >= shortKm && trip.speedKmh !== null && trip.speedKmh < LOCAL_SPEED_KMH,
  )
  if (short.length < MIN_GROUP || local.length < MIN_GROUP) return null
  const extra = rateOver(short)! / rateOver(local)! - 1
  return extra >= MIN_SHORT_EXTRA ? { id: 'shortTrips', count: short.length, extra } : null
}

export function publicChargingFinding(figures: StatsFigures): PublicChargingFinding | null {
  const cost = figures.homeCost + figures.awayCost
  // Without every price the shares would be of something else than what was paid.
  if (figures.unpriced > 0 || figures.awayCost <= 0 || figures.homeCost <= 0) return null
  if (figures.chargedKwh <= 0) return null
  return {
    id: 'publicCharging',
    costShare: figures.awayCost / cost,
    energyShare: figures.awayKwh / figures.chargedKwh,
  }
}

export function busiestDayFinding(trips: readonly StatsTrip[]): BusiestDayFinding | null {
  const km = Array.from({ length: 7 }, () => 0)
  for (const trip of trips) km[trip.weekday]! += trip.km
  const total = km.reduce((sum, v) => sum + v, 0)
  if (trips.length < MIN_GROUP || total <= 0) return null
  const most = Math.max(...km)
  return { id: 'busiestDay', weekday: km.indexOf(most), share: most / total }
}

export const TYRE_READINGS: Record<TyrePosition, (day: DailyStat) => number | null> = {
  frontLeft: (day) => day.tyrePressureFrontLeft,
  frontRight: (day) => day.tyrePressureFrontRight,
  rearLeft: (day) => day.tyrePressureRearLeft,
  rearRight: (day) => day.tyrePressureRearRight,
}
export const TYRE_POSITIONS = Object.keys(TYRE_READINGS) as TyrePosition[]

const LEAK_WINDOW_DAYS = 28
const LEAK_MIN_DAYS = 14
const LEAK_SAMPLE_DAYS = 4
// The car reports in steps of a few hundredths of a bar, so less than this is the step, not a leak.
const LEAK_MIN_BAR = 0.05
const LEAK_MIN_BAR_PER_WEEK = 0.014

function mean(values: readonly number[]): number {
  return values.reduce((sum, v) => sum + v, 0) / values.length
}

/**
 * The tyre going down faster than the others over the last four weeks. Set against the middle one
 * of the other three: weather and a visit to the pump move them all, and one tyre topped up on its
 * own must not make the rest look flat.
 */
export function tyreFinding(stats: readonly DailyStat[]): TyreFinding | null {
  const days = stats
    .filter((day) => TYRE_POSITIONS.every((p) => TYRE_READINGS[p](day) !== null))
    .slice(-LEAK_WINDOW_DAYS)
  if (days.length < LEAK_SAMPLE_DAYS * 2) return null
  const start = days.slice(0, LEAK_SAMPLE_DAYS)
  const end = days.slice(-LEAK_SAMPLE_DAYS)
  const at = (sample: readonly DailyStat[]) =>
    mean(sample.map((day) => Date.parse(`${day.date}T00:00:00Z`) / 86_400_000))
  const apart = at(end) - at(start)
  if (apart + LEAK_SAMPLE_DAYS < LEAK_MIN_DAYS) return null

  const drops = TYRE_POSITIONS.map((position) => {
    const level = (sample: readonly DailyStat[]) =>
      mean(sample.map((day) => TYRE_READINGS[position](day)!))
    return level(start) - level(end)
  })
  let worst: TyreFinding | null = null
  drops.forEach((drop, i) => {
    const others = drops.filter((_, j) => j !== i).sort((a, b) => a - b)
    const extra = drop - others[1]!
    const barPerWeek = extra / (apart / 7)
    if (drop <= 0 || extra < LEAK_MIN_BAR || barPerWeek < LEAK_MIN_BAR_PER_WEEK) return
    if (!worst || barPerWeek > worst.barPerWeek)
      worst = { id: 'tyre', position: TYRE_POSITIONS[i]!, barPerWeek }
  })
  return worst
}

/** Everything worth knowing about the period, the most useful first, at most four. */
export function statsFindings(input: {
  trips: readonly StatsTrip[]
  figures: StatsFigures
  days: readonly DailyStat[]
  onFuel: boolean
  shortKm: number
}): StatsFinding[] {
  const { trips, figures, days, onFuel, shortKm } = input
  return [
    tyreFinding(days),
    coldFinding(trips, onFuel),
    shortTripsFinding(trips, shortKm),
    publicChargingFinding(figures) ?? busiestDayFinding(trips),
  ].filter((finding): finding is StatsFinding => finding !== null)
}
