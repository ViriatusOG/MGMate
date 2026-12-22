import { describe, it, expect } from 'vitest'
import {
  addUp,
  costPerKm,
  coversRange,
  earlierRange,
  fullRangeKm,
  monthsOf,
  pointsOf,
  shiftRange,
  startedIn,
  statsCharges,
  statsTrips,
  totalCost,
  type StatsRange,
} from '@/utils/statsExplorer'
import { charge, dailyStat, logEntry } from './statsFixtures'

const oct = (day: number, hour = 0) => new Date(2026, 9, day, hour)
const range = (first: number, last: number): StatsRange => ({ first: oct(first), last: oct(last) })
const priced = {
  kwh: () => 20,
  cost: (c: { paidAmount: number | null }) => c.paidAmount,
  atHome: (c: { place: string | null }) => c.place === 'home',
}

describe('statsTrips', () => {
  it('works out what a plug-in car used, and leaves hidden trips out', () => {
    const [trip, ...rest] = statsTrips(
      [logEntry(oct(12, 8)), logEntry(oct(12, 9), { isHidden: true })],
      'bev',
      64,
    )

    expect(rest).toEqual([])
    // 12 October 2026 is a Monday.
    expect(trip).toMatchObject({ weekday: 0, hour: 8, km: 20, used: 3, rate: 150 })
  })

  it("reads a plain hybrid's counter as fuel", () => {
    const [trip] = statsTrips([logEntry(oct(12, 8), { energyCounterUsed: 110 })], 'hev', null)

    expect(trip!.used).toBeCloseTo(1.1)
    expect(trip!.rate).toBeCloseTo(5.5)
  })

  it('sorts by when they started, and knows a start the gateway missed is a guess', () => {
    const trips = statsTrips(
      [logEntry(oct(14)), logEntry(oct(13), { leftAfter: oct(12).toISOString() })],
      'bev',
      64,
    )

    expect(trips.map((t) => [t.start.getDate(), t.startKnown])).toEqual([
      [13, false],
      [14, true],
    ])
  })
})

describe('ranges', () => {
  it('compares with the equally long stretch right before', () => {
    expect(earlierRange(range(10, 19))).toEqual({ first: new Date(2026, 8, 30), last: oct(9) })
  })

  it('compares a rolling day with the same hours of the day before', () => {
    const day = { first: oct(18), last: oct(19), since: oct(18, 12) }

    expect(earlierRange(day, oct(19, 12))).toEqual({
      first: oct(17),
      last: oct(18),
      since: oct(17, 12),
      until: oct(18, 12),
    })
  })

  // The clocks go back on 25 October 2026 in the UK: a day is a day, however many hours it has.
  it('moves by calendar days, not by hours', () => {
    expect(shiftRange(range(26, 26), 1).first).toEqual(oct(25))
  })

  it('takes what started in the range, its last day included', () => {
    const items = [9, 10, 11, 12].map((d) => ({ start: oct(d, 23) }))

    expect(startedIn(items, range(10, 11)).map((i) => i.start.getDate())).toEqual([10, 11])
    expect(startedIn(items, { ...range(10, 11), until: oct(11, 23) })).toHaveLength(1)
  })
})

describe('pointsOf', () => {
  it('gives a point to every day', () => {
    expect(pointsOf(range(10, 12), 'day').map((p) => p.key)).toEqual([
      '2026-10-10',
      '2026-10-11',
      '2026-10-12',
    ])
  })

  it('cuts weeks and months off where the range ends', () => {
    // 10 October 2026 is a Saturday.
    expect(pointsOf(range(10, 20), 'week').map((p) => [p.key, p.range.last.getDate()])).toEqual([
      ['2026-10-10', 11],
      ['2026-10-12', 18],
      ['2026-10-19', 20],
    ])
    expect(monthsOf({ first: new Date(2026, 7, 20), last: oct(3) }).map((p) => p.key)).toEqual([
      '2026-08-20',
      '2026-09-01',
      '2026-10-01',
    ])
  })
})

describe('addUp', () => {
  it('adds up distance, energy and cost, and weighs consumption by distance', () => {
    const trips = statsTrips(
      [
        logEntry(oct(12), { distanceKm: 10, energyCounterUsed: 2 }),
        logEntry(oct(13), { distanceKm: 30, energyCounterUsed: 4.5 }),
        // No figure for this one: it counts for the distance, not for the consumption.
        logEntry(oct(14), { distanceKm: 5, energyCounterUsed: null }),
      ],
      'bev',
      null,
    )
    const charges = statsCharges(
      [charge(oct(12)), charge(oct(13), { place: 'public', paidAmount: 12 })],
      priced,
    )

    const figures = addUp(trips, charges, [])

    expect(figures).toMatchObject({ trips: 3, km: 45, used: 6.5, homeCost: 5, awayCost: 12 })
    expect(figures.rate).toBeCloseTo(162.5)
    expect(totalCost(figures)).toBe(17)
    expect(costPerKm(figures)).toBeCloseTo(17 / 45)
  })

  it('does not call a charge without a price free', () => {
    const some = addUp(
      statsTrips([logEntry(oct(12))], 'bev', 64),
      statsCharges([charge(oct(12)), charge(oct(13), { paidAmount: null })], priced),
      [],
    )
    const none = addUp([], statsCharges([charge(oct(13), { paidAmount: null })], priced), [])

    expect([totalCost(some), some.unpriced, costPerKm(some)]).toEqual([5, 1, null])
    expect(totalCost(none)).toBeNull()
  })

  it('has no consumption without trips', () => {
    expect(addUp([], [], [])).toMatchObject({ km: 0, used: null, rate: null, carRangeKm: null })
  })
})

describe('fullRangeKm', () => {
  it("scales the car's estimate up to a full battery", () => {
    expect(fullRangeKm({ electricRangeKm: 190, evSocPercent: 50 })).toBe(380)
  })

  it('leaves out an estimate too close to empty to scale, and a missing one', () => {
    expect(fullRangeKm({ electricRangeKm: 12, evSocPercent: 4 })).toBeNull()
    expect(fullRangeKm({ electricRangeKm: null, evSocPercent: 50 })).toBeNull()
    expect(fullRangeKm({ electricRangeKm: 190, evSocPercent: null })).toBeNull()
  })
})

describe('coversRange', () => {
  const days = (first: number) =>
    Array.from({ length: 20 }, (_, i) =>
      dailyStat(`2026-10-${String(i + 1).padStart(2, '0')}`, {
        batteryVoltage: i + 1 >= first ? 12.6 : null,
      }),
    )

  it('takes a few quiet days at the start for a parked car', () => {
    expect(coversRange(days(4), range(1, 20))).toBe(true)
  })

  it('does not compare with a stretch the car joined part-way', () => {
    expect(coversRange(days(12), range(1, 20))).toBe(false)
    expect(coversRange(days(99), range(1, 20))).toBe(false)
  })
})
