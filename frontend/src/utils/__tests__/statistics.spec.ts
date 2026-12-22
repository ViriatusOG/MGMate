import { describe, it, expect } from 'vitest'
import type { DailyStat } from '@/services/vehicleApi'
import { tripSummary } from '@/services/__tests__/tripFixtures'
import {
  averageMovingSpeedKmh,
  batteryVoltageChange,
  bucketAverages,
  bucketDays,
  bucketMaxes,
  bucketMins,
  bucketTickFormat,
  bucketTotals,
  hasDailyReadings,
  parkingSpots,
  peakDriveHour,
  roundedRange,
} from '@/utils/statistics'

describe('trip statistics', () => {
  it('has nothing to say without trips', () => {
    expect(peakDriveHour([])).toBeNull()
    expect(averageMovingSpeedKmh([])).toBeNull()
    expect(parkingSpots([])).toEqual([])
  })

  it('finds the hour most trips start in, the one seen first winning a tie', () => {
    const at = (hour: number) => new Date(2026, 0, 1, hour, 30).toISOString()
    const trips = [at(17), at(8), at(8), at(17), at(9)].map((startedAt) =>
      tripSummary({ startedAt }),
    )

    expect(peakDriveHour(trips)).toBe(17)
    expect(peakDriveHour([tripSummary({ startedAt: at(7) })])).toBe(7)
  })

  it('counts a spot visited again once and skips trips without an end', () => {
    const spots = parkingSpots([
      tripSummary({
        startLatitude: null,
        startLongitude: null,
        endLatitude: 52.10001,
        endLongitude: 5.10001,
      }),
      tripSummary({ endLatitude: 52.10002, endLongitude: 5.10004 }),
      tripSummary({ endLatitude: 52.2, endLongitude: 5.3 }),
      tripSummary({ endLatitude: null, endLongitude: null }),
    ])

    expect(spots).toEqual([
      { lat: 52.10001, lng: 5.10001 },
      { lat: 52.2, lng: 5.3 },
    ])
  })

  it('counts where the first trip set off from, where the car stood as the period began', () => {
    const spots = parkingSpots([
      tripSummary({
        startLatitude: 51.45,
        startLongitude: -0.97,
        endLatitude: 51.41,
        endLongitude: -0.95,
      }),
      tripSummary({
        startLatitude: 51.41,
        startLongitude: -0.95,
        endLatitude: 51.45,
        endLongitude: -0.97,
      }),
    ])

    expect(spots).toEqual([
      { lat: 51.45, lng: -0.97 },
      { lat: 51.41, lng: -0.95 },
    ])
  })

  it('without trips, counts the one place the car stood when it is known', () => {
    const home = { lat: 51.45, lng: -0.97 }

    expect(parkingSpots([], home)).toEqual([home])
    expect(parkingSpots([])).toEqual([])
  })

  it('weighs each trip by the readings behind its average speed', () => {
    const trips = [
      tripSummary({ avgMovingSpeedKmh: 30, movingSpeedSamples: 30 }),
      tripSummary({ avgMovingSpeedKmh: 110, movingSpeedSamples: 10 }),
      tripSummary({ avgMovingSpeedKmh: null, movingSpeedSamples: 0 }),
    ]

    expect(averageMovingSpeedKmh(trips)).toBe(50)
  })
})

export function day(date: string, overrides: Partial<DailyStat> = {}): DailyStat {
  return {
    date,
    evSocPercent: null,
    fuelLevelPercent: null,
    tyrePressureFrontLeft: null,
    tyrePressureFrontRight: null,
    tyrePressureRearLeft: null,
    tyrePressureRearRight: null,
    batteryVoltage: null,
    counterTotal: null,
    ...overrides,
  }
}

describe('days, weeks and months', () => {
  it('keeps every day its own point when charting per day', () => {
    const buckets = bucketDays([day('2026-09-25'), day('2026-09-26')], 'day')

    expect(buckets.map((b) => b.key)).toEqual(['2026-09-25', '2026-09-26'])
    expect(buckets[0]!.start).toEqual(new Date(2026, 8, 25))
  })

  // 21 September 2026 is a Monday.
  it('groups days into weeks from Monday', () => {
    const days = ['2026-09-20', '2026-09-21', '2026-09-27', '2026-09-28'].map((d) => day(d))

    const weeks = bucketDays(days, 'week')

    expect(weeks.map((b) => [b.key, b.days.length])).toEqual([
      ['2026-09-14', 1],
      ['2026-09-21', 2],
      ['2026-09-28', 1],
    ])
    // A week cut off by the start of the period is labelled from its first day in it.
    expect(weeks[0]!.start).toEqual(new Date(2026, 8, 20))
    expect(weeks[1]!.start).toEqual(new Date(2026, 8, 21))
  })

  it('groups days into calendar months', () => {
    const days = ['2026-08-31', '2026-09-01', '2026-09-30'].map((d) => day(d))

    expect(bucketDays(days, 'month').map((b) => [b.key, b.days.length])).toEqual([
      ['2026-08-01', 1],
      ['2026-09-01', 2],
    ])
  })

  it('averages levels and adds up energy over a point, leaving an empty point empty', () => {
    const buckets = bucketDays(
      [
        day('2026-09-21', { evSocPercent: 60, counterTotal: 2 }),
        day('2026-09-22', { evSocPercent: 80, counterTotal: 3.5 }),
        day('2026-09-28'),
      ],
      'week',
    )

    expect(bucketAverages(buckets, (d) => d.evSocPercent)).toEqual([70, null])
    expect(bucketTotals(buckets, (d) => d.counterTotal)).toEqual([5.5, null])
  })

  // An older server leaves out what it does not know of, which must not turn a chart to NaN.
  it('reads a figure the server does not send as no reading', () => {
    const { batteryVoltage: _, ...older } = day('2026-09-21')
    const buckets = bucketDays(
      [older as DailyStat, day('2026-09-22', { batteryVoltage: 12.5 })],
      'day',
    )

    expect(bucketAverages(buckets, (d) => d.batteryVoltage)).toEqual([null, 12.5])
    expect(bucketMins(buckets, (d) => d.batteryVoltageMin)).toEqual([null, null])
  })

  it("keeps a point's lowest and highest daily value", () => {
    const buckets = bucketDays(
      [
        day('2026-09-21', { exteriorTemperature: 4 }),
        day('2026-09-22', { exteriorTemperature: 11 }),
      ],
      'week',
    )

    expect(bucketMins(buckets, (d) => d.exteriorTemperature)).toEqual([4])
    expect(bucketMaxes(buckets, (d) => d.exteriorTemperature)).toEqual([11])
  })

  it('names months on the axis by name, and adds the year across a new year', () => {
    const sameYear = bucketDays([day('2026-01-05'), day('2026-03-05')], 'month')
    const twoYears = bucketDays([day('2025-12-05'), day('2026-01-05')], 'month')

    expect(bucketTickFormat(sameYear, 'month')).toEqual({ month: 'short' })
    expect(bucketTickFormat(twoYears, 'month')).toEqual({ month: 'short', year: 'numeric' })
    expect(bucketTickFormat(sameYear, 'day')).toEqual({ day: 'numeric', month: 'short' })
  })

  it('knows whether the car reported anything in the period', () => {
    expect(hasDailyReadings([day('2026-09-25'), day('2026-09-26')])).toBe(false)
    expect(hasDailyReadings([day('2026-09-25', { batteryVoltage: 12.5 })])).toBe(true)
  })

  it('tracks the 12 V battery from its first day with a reading to its last', () => {
    const days = [
      day('2026-09-24', { batteryVoltage: 12.6 }),
      day('2026-09-25'),
      day('2026-09-26', { batteryVoltage: 12.45 }),
    ]

    expect(batteryVoltageChange(days)).toBe(-0.15)
    expect(batteryVoltageChange([day('2026-09-24')])).toBeNull()
  })

  it('widens a chart range to round numbers in the unit shown', () => {
    expect(roundedRange(1.5, 3.5)).toEqual({ min: 1.5, max: 3.5 })
    expect(roundedRange(21.76, 50.76)).toEqual({ min: 20, max: 55 })
  })
})
