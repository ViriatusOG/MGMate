import { computed, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { VehicleType } from '@/services/vehicleApi'
import { useUnits } from '@/composables/useUnits'
import { energyUnit } from '@/utils/energy'
import { formatNumber } from '@/utils/format'
import { totalCost, type StatsFigures } from '@/utils/statsExplorer'
import { formatMoney, type Currency } from '@/utils/tariff'
import type { Quantity } from '@/utils/units'

export type StatsMetricId = 'distance' | 'consumption' | 'range' | 'energy' | 'cost'

/** One figure the statistics page can chart, reading what a stretch of days adds up to. */
export interface StatsMetric {
  id: StatsMetricId
  label: string
  /** Totals are bars from zero; an average or a level is a line. */
  bars: boolean
  /** In the unit shown; null when there is nothing to say. */
  value: (figures: StatsFigures) => number | null
  /** The number and its unit apart, for a tile that styles them apart. */
  parts: (value: number) => { value: string; unit?: string }
  /** The value with its unit, for a sentence. */
  text: (value: number) => string
  tick: (value: number, decimals: number) => string
  /** Which way is good news; null when it is neither, as for distance. */
  better: 'up' | 'down' | null
}

export interface StatsMetricsOptions {
  vehicleType: Ref<VehicleType>
  capacityKwh: Ref<number | null>
  currency: Ref<Currency>
}

/** Consumption, in the quantity and decimals this drivetrain quotes it in. */
export function useConsumption(vehicleType: Ref<VehicleType>) {
  const units = useUnits()
  return computed(() => {
    const onFuel = energyUnit(vehicleType.value) === 'litres'
    const quantity: Quantity = onFuel ? 'fuelConsumption' : 'energyPerDistance'
    const u = units.value
    const higherIsBetter = u.isReciprocal(quantity)
    // 3.6 against 3.7 mi/kWh hides most of what changes it; Wh per mile needs no decimals.
    const decimals = !onFuel && higherIsBetter ? 2 : u.decimals(quantity)
    return {
      onFuel,
      higherIsBetter,
      decimals,
      unit: u.symbol(quantity),
      convert: (rate: number) => u.convert(quantity, rate),
      format: (rate: number) => u.format(quantity, rate, { decimals }) ?? '-',
    }
  })
}

/**
 * The figures the page opens with. A plain hybrid has no battery to plan with, so it gets no
 * range and no charging cost, and its energy is fuel.
 */
export function useStatsMetrics({ vehicleType, capacityKwh, currency }: StatsMetricsOptions) {
  const { t } = useI18n()
  const units = useUnits()
  const consumption = useConsumption(vehicleType)

  /**
   * How far a full battery goes at a consumption, in km. A battery-electric car only: part of a
   * plug-in hybrid's distance is driven on fuel.
   */
  function rangeAt(rate: number | null): number | null {
    const capacity = capacityKwh.value
    if (vehicleType.value !== 'bev' || rate === null || rate <= 0 || !capacity) return null
    return (capacity * 1000) / rate
  }

  const metrics = computed<StatsMetric[]>(() => {
    const u = units.value
    const use = consumption.value

    const make = (
      id: StatsMetricId,
      metric: Pick<StatsMetric, 'bars' | 'value' | 'better'>,
      unit: string,
      decimals: number,
    ): StatsMetric => ({
      id,
      label: t(`statistics.metrics.${use.onFuel && id === 'energy' ? 'fuel' : id}`),
      parts: (v) => ({ value: formatNumber(v, decimals, true), unit }),
      text: (v) =>
        `${formatNumber(v, id === 'consumption' ? decimals : Math.max(1, decimals), true)} ${unit}`,
      tick: (v, d) => formatNumber(v, d, true),
      ...metric,
    })
    const inDistance = (km: number | null) => (km === null ? null : u.convert('distance', km))

    const list = [
      make(
        'distance',
        { bars: true, better: null, value: (f) => inDistance(f.km) },
        u.symbol('distance'),
        0,
      ),
      make(
        'consumption',
        {
          bars: false,
          better: use.higherIsBetter ? 'up' : 'down',
          value: (f) => (f.rate === null ? null : use.convert(f.rate)),
        },
        use.unit,
        use.decimals,
      ),
    ]
    if (!use.onFuel) {
      list.push({
        ...make(
          'range',
          {
            bars: false,
            better: 'up',
            // Without a consumption to go by, what the car itself says.
            value: (f) => inDistance(vehicleType.value === 'bev' ? rangeAt(f.rate) : f.carRangeKm),
          },
          u.symbol('distance'),
          0,
        ),
        text: (v) => `${formatNumber(v, 0, true)} ${u.symbol('distance')}`,
      })
    }
    list.push(
      make(
        'energy',
        {
          bars: true,
          better: null,
          value: (f) =>
            f.used === null ? null : use.onFuel ? u.convert('volume', f.used) : f.used,
        },
        use.onFuel ? u.symbol('volume') : t('common.kwh'),
        use.onFuel ? 1 : 0,
      ),
    )
    if (!use.onFuel) {
      list.push({
        id: 'cost',
        label: t('statistics.metrics.cost'),
        bars: true,
        better: 'down',
        value: totalCost,
        parts: (v) => ({ value: formatMoney(v, currency.value) }),
        text: (v) => formatMoney(v, currency.value),
        tick: (v, d) => formatMoney(v, currency.value, d === 0 ? 0 : 2),
      })
    }
    return list
  })

  return { metrics, consumption, rangeAt }
}
