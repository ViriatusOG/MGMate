import type { TelemetrySnapshot } from '@/services/vehicleApi'

/**
 * The charging power in kW the car reports right now: the high-voltage power when it carries one
 * (its absolute value — the sign only says which way the power flows), and otherwise the on-board
 * charger's own three- or single-phase figure. The live-charge composable and the phone Overview's
 * range card show the same number, so it is worked out in one place.
 */
export function livePowerKw(status: TelemetrySnapshot | null): number | null {
  const hv = status?.hvPower ?? null
  if (hv !== null && hv !== 0) return Math.abs(hv)
  return status?.obcPowerThreePhase ?? status?.obcPowerSinglePhase ?? null
}