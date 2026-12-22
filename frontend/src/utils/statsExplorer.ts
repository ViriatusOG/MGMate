import type { ChargeSession } from '@/services/chargesApi'
import type { TripLogEntry } from '@/services/tripLogApi'
import type { DailyStat, VehicleType } from '@/services/vehicleApi'
import { localDateKey, startOfLocalDay } from '@/utils/dates'
import { energyUnit, litres, litresPer100Km, tripEnergy } from '@/utils/energy'
import { hasDailyReadings } from '@/utils/statistics'
import { daysBetween, groupingFor, parseLocalDate, type StatsGrouping } from '@/utils/statsPeriod'
import { loggedDistanceKm } from '@/utils/tripLog'

/**
 * What the statistics page adds up: the trips, charges and daily readings of any stretch of days,
 * so the period, the days zoomed in to, the days before them and a single bar of the chart are all
 * worked out by the same rules. Everything here is metric; useUnits turns it into what is shown.
 */

/** A saved trip with what the page compares trips by. */
export interface StatsTrip {
  entry: TripLogEntry
  start: Date
  /** 0 for Monday to 6 for Sunday, as weeks are charted. */
  weekday: number
  hour: number
  /** False on a drive the gateway missed: when it left is not known. */
  startKnown: boolean
  km: number
  /** kWh on a plug-in car, litres of fuel on a plain hybrid; null when the trip has no figure. */
  used: number | null
  /** What it used over its distance: Wh/km, or L/100 km on a plain hybrid. */
  rate: number | null
  temperature: number | null
  speedKmh: number | null
}

/** A charge with where it was, what it added and what it cost. */
export interface StatsCharge {
  charge: ChargeSession
  start: Date
  atHome: boolean
  kwh: number | null
  /** Null when neither a price typed in nor the tariff covers it. */
  cost: number | null
}

/** Days on the calendar, both included; `since` and `until` narrow them for a rolling day. */
export interface StatsRange {
  first: Date
  last: Date
  since?: Date
  until?: Date
}

function addDays(day: Date, days: number): Date {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + days)
}

/** The trips that count: hidden ones stay out, as they stay out of every other total. */
export function statsTrips(
  entries: readonly TripLogEntry[],
  vehicleType: VehicleType,
  capacityKwh: number | null,
): StatsTrip[] {
  const onFuel = energyUnit(vehicleType) === 'litres'
  return entries
    .filter((entry) => !entry.isHidden)
    .map((entry) => {
      const start = new Date(entry.startedAt)
      const km = loggedDistanceKm(entry)
      const counter = entry.energyCounterUsed ?? null
      const energy = tripEnergy(entry, km, vehicleType, capacityKwh)
      const fuel = onFuel && counter !== null && counter > 0 ? counter : null
      return {
        entry,
        start,
        weekday: (start.getDay() + 6) % 7,
        hour: start.getHours(),
        startKnown: !entry.leftAfter,
        km,
        used: onFuel ? litres(fuel) : (energy?.kwh ?? null),
        rate: onFuel ? litresPer100Km(fuel, km) : (energy?.whPerKm ?? null),
        temperature: entry.outsideTemperature ?? null,
        speedKmh: entry.avgMovingSpeedKmh,
      }
    })
    .sort((a, b) => a.start.getTime() - b.start.getTime())
}

/** The charges that count, priced and placed by the caller, who knows the tariff and home. */
export function statsCharges(
  charges: readonly ChargeSession[],
  figures: {
    kwh: (charge: ChargeSession) => number | null
    cost: (charge: ChargeSession) => number | null
    atHome: (charge: ChargeSession) => boolean
  },
): StatsCharge[] {
  return charges
    .filter((charge) => !charge.isHidden)
    .map((charge) => ({
      charge,
      start: new Date(charge.startedAt),
      atHome: figures.atHome(charge),
      kwh: figures.kwh(charge),
      cost: figures.cost(charge),
    }))
    .sort((a, b) => a.start.getTime() - b.start.getTime())
}

export function rangeDays(range: StatsRange): number {
  return daysBetween(range.first, range.last)
}

/** How many days back the stretch before a range lies: its own length, or a day for a rolling day. */
export function rangeShift(range: StatsRange): number {
  return range.since ? 1 : rangeDays(range)
}

/** The range moved back by a number of days, at the same times of day. */
export function shiftRange(range: StatsRange, days: number): StatsRange {
  const back = (moment: Date) =>
    new Date(
      moment.getFullYear(),
      moment.getMonth(),
      moment.getDate() - days,
      moment.getHours(),
      moment.getMinutes(),
    )
  return {
    first: addDays(range.first, -days),
    last: addDays(range.last, -days),
    ...(range.since ? { since: back(range.since) } : {}),
    ...(range.until ? { until: back(range.until) } : {}),
  }
}

/** The equally long stretch right before a range, for the page to compare with. */
export function earlierRange(range: StatsRange, now: Date = new Date()): StatsRange {
  return shiftRange(
    range.since ? { ...range, until: range.until ?? now } : range,
    rangeShift(range),
  )
}

function bounds(range: StatsRange): [number, number] {
  const end = addDays(range.last, 1).getTime()
  return [
    (range.since ?? startOfLocalDay(range.first)).getTime(),
    range.until ? Math.min(end, range.until.getTime()) : end,
  ]
}

/** The trips or charges that started in the range. */
export function startedIn<T extends { start: Date }>(items: readonly T[], range: StatsRange): T[] {
  const [from, to] = bounds(range)
  return items.filter((item) => item.start.getTime() >= from && item.start.getTime() < to)
}

/** The daily readings of the range's days. */
export function daysIn(stats: readonly DailyStat[], range: StatsRange): DailyStat[] {
  const from = localDateKey(range.first)
  const to = localDateKey(range.last)
  return stats.filter((day) => day.date >= from && day.date <= to)
}

// Below this charge level the car's estimate scaled up to a full battery is mostly rounding.
const MIN_SOC_FOR_RANGE = 10

/** The electric range the car would show on a full battery, from its estimate that day. */
export function fullRangeKm(
  day: Pick<DailyStat, 'electricRangeKm' | 'evSocPercent'>,
): number | null {
  const range = day.electricRangeKm ?? null
  const soc = day.evSocPercent
  if (range === null || range <= 0 || soc === null || soc < MIN_SOC_FOR_RANGE) return null
  return range / (soc / 100)
}

/** What a stretch of days adds up to. */
export interface StatsFigures {
  trips: number
  km: number
  /** Over the trips whose energy is known: kWh, or litres on a plain hybrid. Null without any. */
  used: number | null
  /** Consumption over those same trips: Wh/km, or L/100 km. Null without any. */
  rate: number | null
  charges: number
  /** Charges without a price: the cost leaves them out. */
  unpriced: number
  homeCost: number
  awayCost: number
  chargedKwh: number
  awayKwh: number
  /** The range the car would show on a full battery, averaged over the days it reported one. */
  carRangeKm: number | null
}

export function addUp(
  trips: readonly StatsTrip[],
  charges: readonly StatsCharge[],
  days: readonly DailyStat[],
): StatsFigures {
  let km = 0
  let used = 0
  let usedKm = 0
  // Wh on a plug-in car and litres x 100 on a hybrid: what the rate is per km of.
  let weight = 0
  for (const trip of trips) {
    km += trip.km
    if (trip.used === null || trip.rate === null) continue
    used += trip.used
    usedKm += trip.km
    weight += trip.rate * trip.km
  }
  const figures: StatsFigures = {
    trips: trips.length,
    km,
    used: usedKm > 0 ? used : null,
    rate: usedKm > 0 ? weight / usedKm : null,
    charges: charges.length,
    unpriced: 0,
    homeCost: 0,
    awayCost: 0,
    chargedKwh: 0,
    awayKwh: 0,
    carRangeKm: null,
  }
  for (const { atHome, kwh, cost } of charges) {
    figures.chargedKwh += kwh ?? 0
    if (!atHome) figures.awayKwh += kwh ?? 0
    if (cost === null) figures.unpriced++
    else if (atHome) figures.homeCost += cost
    else figures.awayCost += cost
  }
  const ranges = days.map(fullRangeKm).filter((v): v is number => v !== null)
  if (ranges.length) figures.carRangeKm = ranges.reduce((sum, v) => sum + v, 0) / ranges.length
  return figures
}

/** What the priced charges cost, or null when charges were made and none has a price. */
export function totalCost(figures: StatsFigures): number | null {
  if (figures.charges > 0 && figures.unpriced === figures.charges) return null
  return figures.homeCost + figures.awayCost
}

/** What a km cost to charge for; null while a charge has no price, as on the Reports page. */
export function costPerKm(figures: StatsFigures): number | null {
  const cost = totalCost(figures)
  if (cost === null || cost <= 0 || figures.unpriced > 0 || figures.km <= 0) return null
  return cost / figures.km
}

/** One point of the charts: a day, a week from Monday or a month, cut off where the range ends. */
export interface StatsPoint {
  key: string
  range: StatsRange
}

export function pointsOf(
  range: StatsRange,
  grouping: StatsGrouping = groupingFor(rangeDays(range)),
): StatsPoint[] {
  const points: StatsPoint[] = []
  let first = startOfLocalDay(range.first)
  while (first <= range.last) {
    let end = first
    if (grouping === 'week') end = addDays(first, 6 - ((first.getDay() + 6) % 7))
    if (grouping === 'month') end = new Date(first.getFullYear(), first.getMonth() + 1, 0)
    const last = end > range.last ? range.last : end
    points.push({
      key: localDateKey(first),
      range: {
        first,
        last,
        ...(range.since && first <= range.since ? { since: range.since } : {}),
        ...(range.until && last >= startOfLocalDay(range.until) ? { until: range.until } : {}),
      },
    })
    first = addDays(last, 1)
  }
  return points
}

/**
 * Whether the car was already being recorded for the stretch before the period. A stretch it only
 * joined part-way would make every total look as if it had shot up since.
 */
export function coversRange(stats: readonly DailyStat[], range: StatsRange): boolean {
  const days = daysIn(stats, range)
  const firstRead = days.findIndex((day) => hasDailyReadings([day]))
  if (firstRead === -1) return false
  const reported = parseLocalDate(days[firstRead]!.date)!
  // A few quiet days at the start are a parked car, not a missing record.
  const slack = Math.max(3, Math.round(rangeDays(range) * 0.1))
  return daysBetween(range.first, reported) - 1 <= slack
}

/** One month of the period, cut off where the period starts or ends. */
export function monthsOf(range: StatsRange): StatsPoint[] {
  return pointsOf(range, 'month')
}
