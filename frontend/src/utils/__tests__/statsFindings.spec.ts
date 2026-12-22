import { describe, it, expect } from 'vitest'
import type { TripLogEntry } from '@/services/tripLogApi'
import { addUp, statsTrips } from '@/utils/statsExplorer'
import {
  busiestDayFinding,
  coldFinding,
  factorDots,
  publicChargingFinding,
  shortTripsFinding,
  statsFindings,
  tyreFinding,
  typicalCurve,
  valueAt,
} from '@/utils/statsFindings'
import { dailyStat, logEntry } from './statsFixtures'

/** One trip a day from 1 October, 20 km at 150 Wh/km unless told otherwise. */
function trips(count: number, each: (i: number) => Partial<TripLogEntry> = () => ({})) {
  return statsTrips(
    Array.from({ length: count }, (_, i) => logEntry(new Date(2026, 9, i + 1, 8), each(i))),
    'bev',
    64,
  )
}
// 200 Wh/km at freezing, 10 less for every degree above it.
const byTemperature = (i: number) => ({
  outsideTemperature: i,
  energyCounterUsed: (20 * (200 - 5 * i)) / 1000,
})

describe('factorDots', () => {
  it('sorts the trips along the factor', () => {
    const dots = factorDots(
      trips(3, (i) => ({ outsideTemperature: 9 - i })),
      'temperature',
      false,
    )

    expect(dots.map((d) => d.x)).toEqual([7, 8, 9])
  })

  it('leaves out what is no real consumption', () => {
    const odd = [
      { distanceKm: 1, energyCounterUsed: 0.2 },
      { energyCounterUsed: 0.1 },
      { energyCounterUsed: 30 },
      { outsideTemperature: null },
    ]

    expect(
      factorDots(
        trips(4, (i) => odd[i]!),
        'temperature',
        false,
      ),
    ).toEqual([])
  })
})

describe('the typical curve', () => {
  it('needs enough trips to say what is typical', () => {
    expect(typicalCurve(factorDots(trips(7, byTemperature), 'temperature', false))).toEqual([])
  })

  it('averages the trips in groups along the factor', () => {
    const curve = typicalCurve(factorDots(trips(10, byTemperature), 'temperature', false))

    expect(curve.map((p) => p.x)).toEqual([2, 7])
    expect(curve[0]!.rate).toBeCloseTo(190)
    expect(curve[1]!.rate).toBeCloseTo(165)
  })

  it('reads between its points and stays level beyond them', () => {
    const curve = [
      { x: 0, rate: 200 },
      { x: 10, rate: 100 },
    ]

    expect([-5, 0, 2.5, 10, 30].map((x) => valueAt(curve, x))).toEqual([200, 200, 175, 100, 100])
    expect(valueAt([], 3)).toBeNull()
  })
})

describe('findings', () => {
  it('sees the cold only when it was cold for some trips and mild for others', () => {
    expect(coldFinding(trips(10, byTemperature), false)).toMatchObject({
      cold: { x: 2 },
      mild: { x: 7 },
    })
    expect(coldFinding(trips(10), false)).toBeNull()
  })

  it('sets short trips against longer local ones, not against the motorway', () => {
    const each = (i: number) =>
      i < 5
        ? { distanceKm: 5, energyCounterUsed: 0.9 }
        : i < 10
          ? { distanceKm: 20, energyCounterUsed: 3 }
          : { distanceKm: 90, energyCounterUsed: 20, avgMovingSpeedKmh: 105 }

    const finding = shortTripsFinding(trips(14, each), 8)!

    expect(finding.count).toBe(5)
    expect(finding.extra).toBeCloseTo(0.2)
    expect(shortTripsFinding(trips(3, each), 8)).toBeNull()
  })

  it('compares what charging away cost with the energy it gave', () => {
    const figures = {
      ...addUp([], [], []),
      homeCost: 30,
      awayCost: 10,
      chargedKwh: 100,
      awayKwh: 20,
    }

    expect(publicChargingFinding(figures)).toMatchObject({ costShare: 0.25, energyShare: 0.2 })
    expect(publicChargingFinding({ ...figures, unpriced: 1 })).toBeNull()
    expect(publicChargingFinding({ ...figures, awayCost: 0 })).toBeNull()
  })

  it('finds the weekday most of the distance is driven on', () => {
    // 1 October 2026 is a Thursday; the third trip is on the Saturday.
    const finding = busiestDayFinding(trips(4, (i) => ({ distanceKm: i === 2 ? 70 : 10 })))

    expect(finding).toMatchObject({ weekday: 5, share: 0.7 })
    expect(busiestDayFinding(trips(2))).toBeNull()
  })
})

describe('tyreFinding', () => {
  type Pressures = [number, number, number, number]
  const days = (count: number, at: (i: number) => Pressures) =>
    Array.from({ length: count }, (_, i) => {
      const [fl, fr, rl, rr] = at(i)
      return dailyStat(`2026-10-${String(i + 1).padStart(2, '0')}`, {
        tyrePressureFrontLeft: fl,
        tyrePressureFrontRight: fr,
        tyrePressureRearLeft: rl,
        tyrePressureRearRight: rr,
      })
    })

  it('names the tyre going down faster than the others', () => {
    const finding = tyreFinding(days(28, (i) => [2.5, 2.5, 2.5 - 0.005 * i, 2.5]))

    expect(finding?.position).toBe('rearLeft')
    expect(finding?.barPerWeek).toBeCloseTo(0.035)
  })

  it('does not blame a tyre for the weather, which takes all four down', () => {
    expect(
      tyreFinding(days(28, (i) => [2.5, 2.5, 2.5, 2.5].map((v) => v - 0.006 * i) as Pressures)),
    ).toBeNull()
  })

  it('does not blame the rest when one tyre was topped up', () => {
    expect(tyreFinding(days(28, (i) => [i < 14 ? 2.3 : 2.6, 2.5, 2.5, 2.5]))).toBeNull()
  })

  it('waits for two weeks of readings', () => {
    expect(tyreFinding(days(10, (i) => [2.5, 2.5, 2.5 - 0.02 * i, 2.5]))).toBeNull()
  })
})

describe('statsFindings', () => {
  it('says nothing about a period without trips', () => {
    expect(
      statsFindings({ trips: [], figures: addUp([], [], []), days: [], onFuel: false, shortKm: 8 }),
    ).toEqual([])
  })

  it('names the busiest day only while charging away has nothing to say', () => {
    const some = trips(10)
    const ids = (figures: ReturnType<typeof addUp>) =>
      statsFindings({ trips: some, figures, days: [], onFuel: false, shortKm: 8 }).map((f) => f.id)

    expect(ids(addUp(some, [], []))).toEqual(['busiestDay'])
    expect(ids({ ...addUp(some, [], []), homeCost: 5, awayCost: 5, chargedKwh: 30 })).toEqual([
      'publicCharging',
    ])
  })
})
