import type { ChargeSession } from '@/services/chargesApi'
import type { TripLogEntry } from '@/services/tripLogApi'
import type { DailyStat } from '@/services/vehicleApi'

/** Test data shared by the specs of everything on the statistics page. Not a spec itself. */

/** A 20 km trip that used 3 kWh, 150 Wh/km, at a given local time. */
export function logEntry(startedAt: Date, overrides: Partial<TripLogEntry> = {}): TripLogEntry {
  return {
    id: startedAt.getTime(),
    startedAt: startedAt.toISOString(),
    endedAt: new Date(startedAt.getTime() + 30 * 60_000).toISOString(),
    distanceKm: 20,
    startLatitude: 51.45,
    startLongitude: -0.97,
    endLatitude: 51.41,
    endLongitude: -1.32,
    odometerStartKm: null,
    odometerEndKm: null,
    startPlace: null,
    endPlace: null,
    purpose: null,
    notes: null,
    purposeIsAutomatic: false,
    isHidden: false,
    isEdited: false,
    maxSpeedKmh: 80,
    avgMovingSpeedKmh: 45,
    energyCounterUsed: 3,
    outsideTemperature: 10,
    ...overrides,
  }
}

/** A 20 kWh charge at home. */
export function charge(startedAt: Date, overrides: Partial<ChargeSession> = {}): ChargeSession {
  return {
    id: startedAt.getTime(),
    startedAt: startedAt.toISOString(),
    endedAt: new Date(startedAt.getTime() + 3 * 3_600_000).toISOString(),
    socStartPercent: 40,
    socEndPercent: 72,
    energyAddedKwh: 20,
    maxPowerKw: 7,
    chargeType: 'AC',
    latitude: 51.45,
    longitude: -0.97,
    odometerKm: null,
    stopReason: null,
    socTargetPercent: 80,
    notes: null,
    place: 'home',
    paidAmount: 5,
    isHidden: false,
    chargerEnergyKwh: 22,
    ...overrides,
  }
}

export function dailyStat(date: string, overrides: Partial<DailyStat> = {}): DailyStat {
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
