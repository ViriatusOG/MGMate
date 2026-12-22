import { describe, it, expect } from 'vitest'
import { livePowerKw } from '@/utils/chargePower'
import type { TelemetrySnapshot } from '@/services/vehicleApi'

// Only the three power fields are read, so a partial status stands in for the real one.
function status(overrides: Partial<TelemetrySnapshot>): TelemetrySnapshot {
  return {
    hvPower: null,
    obcPowerThreePhase: null,
    obcPowerSinglePhase: null,
    ...overrides,
  } as unknown as TelemetrySnapshot
}

describe('livePowerKw', () => {
  it('takes the high-voltage power, whichever way it is signed', () => {
    expect(livePowerKw(status({ hvPower: 11 }))).toBe(11)
    expect(livePowerKw(status({ hvPower: -7.5 }))).toBe(7.5)
  })

  it('falls back to the on-board charger when the high-voltage power is zero or absent', () => {
    expect(
      livePowerKw(status({ hvPower: 0, obcPowerThreePhase: 3.2, obcPowerSinglePhase: 1.4 })),
    ).toBe(3.2)
    expect(
      livePowerKw(status({ hvPower: null, obcPowerThreePhase: null, obcPowerSinglePhase: 1.4 })),
    ).toBe(1.4)
  })

  it('has nothing to show without a status or without any power figure', () => {
    expect(livePowerKw(null)).toBeNull()
    expect(livePowerKw(status({}))).toBeNull()
  })
})
