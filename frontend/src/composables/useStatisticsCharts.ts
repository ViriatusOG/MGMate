import { computed, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ChartData, ChartOptions } from 'chart.js'
import type { StatsChartType } from '@/components/StatsChartCard.vue'
import type { DailyStat } from '@/services/vehicleApi'
import type { VehicleType } from '@/stores/vehicle'
import { energyUnit, litres } from '@/utils/energy'
import { formatDate, numberLocale } from '@/utils/format'
import {
  bucketAverages,
  bucketTickFormat,
  bucketTotals,
  roundedRange,
  roundTo2,
  type StatsBucket,
} from '@/utils/statistics'
import type { StatsGrouping } from '@/utils/statsPeriod'
import { burnsFuel, plugsIn } from '@/utils/vehicleType'
import { useChartTheme } from './useChartTheme'
import { useUnits } from './useUnits'
import { useRecommendedTyrePressure, useTyrePressureThresholds } from './useTyrePressureThresholds'

export interface ChartDef {
  icon: string
  title: string
  type: StatsChartType
  data: ChartData<StatsChartType>
  options: ChartOptions<StatsChartType>
}

// Named in the legend by their short translated position (FL in English, LV in Dutch).
const TYRE_SERIES: {
  position: 'frontLeft' | 'frontRight' | 'rearLeft' | 'rearRight'
  read: (d: DailyStat) => number | null
  color: string
}[] = [
  { position: 'frontLeft', read: (p) => p.tyrePressureFrontLeft, color: '#f59e0b' },
  { position: 'frontRight', read: (p) => p.tyrePressureFrontRight, color: '#ef4444' },
  { position: 'rearLeft', read: (p) => p.tyrePressureRearLeft, color: '#8b5cf6' },
  { position: 'rearRight', read: (p) => p.tyrePressureRearRight, color: '#ec4899' },
]

/** A level the car reports in percent: the fuel tank's, or the traction battery's charge. */
export type LevelKind = 'fuel' | 'battery'

// Each level's line, in the colours every chart draws it in, filled where it is the only line.
const LEVEL_SERIES: Record<
  LevelKind,
  {
    labelKey: string
    icon: string
    read: (d: DailyStat) => number | null
    color: string
    fill: string
  }
> = {
  battery: {
    labelKey: 'vehicle.evSoc',
    icon: 'bolt',
    read: (d) => d.evSocPercent,
    color: '#10b981',
    fill: 'rgba(16,185,129,0.1)',
  },
  fuel: {
    labelKey: 'vehicle.fuel',
    icon: 'gas-pump',
    read: (d) => d.fuelLevelPercent,
    color: '#3b82f6',
    fill: 'rgba(59,130,246,0.1)',
  },
}

// A level's axis runs the whole way, so a quarter tank looks like one.
const PERCENT_AXIS = { min: 0, max: 100 }

// Every line series shares the same shape and styling; only label, data and colour differ.
function lineDataset(label: string, data: (number | null)[], color: string, fillColor?: string) {
  return {
    label,
    data,
    borderColor: color,
    backgroundColor: fillColor ?? 'transparent',
    fill: fillColor !== undefined,
    tension: 0.3,
    spanGaps: true,
    pointRadius: 2,
    pointHoverRadius: 4,
  }
}

/**
 * What every chart of a period's points shares: each point's name, in full for the tooltip and
 * briefly for the axis, the axes, legend and theme colours, and the line a level draws.
 */
function useChartFrame(buckets: Ref<StatsBucket[]>, grouping: Ref<StatsGrouping>) {
  const { t } = useI18n()
  const chartTheme = useChartTheme()

  // The tooltip names a point in full: the day, the week it starts, or the month.
  const labels = computed(() =>
    buckets.value.map((b) => {
      if (grouping.value === 'month') return formatDate(b.start, { month: 'long', year: 'numeric' })
      const day = formatDate(b.start)
      return grouping.value === 'week' ? t('statistics.weekOf', { date: day }) : day
    }),
  )
  // The axis names each point briefly, since a month of full dates crowds a phone's chart.
  const tickLabels = computed(() => {
    const options = bucketTickFormat(buckets.value, grouping.value)
    return buckets.value.map((b) => formatDate(b.start, options))
  })

  // All charts share the same responsive/axis setup; they differ only in aspect ratio, legend
  // and y-axis range. The locale makes axis and tooltip numbers read like the rest of the page,
  // and the theme's colours make the axes, grid and legend fit it.
  function chartOptions(aspectRatio: number, legend: boolean, y: { min?: number; max?: number }) {
    const { text, grid } = chartTheme.value
    const axis = { grid: { color: grid }, border: { color: grid } }
    return {
      locale: numberLocale(),
      responsive: true,
      maintainAspectRatio: true,
      aspectRatio,
      animation: false as const,
      // Answers wherever the chart is pointed at or tapped, not only right on a small dot.
      interaction: { mode: 'index' as const, intersect: false },
      // Short swatches leave a phone room for more legend entries on one line.
      plugins: { legend: { display: legend, labels: { color: text, boxWidth: 20 } } },
      scales: {
        x: {
          ...axis,
          ticks: {
            color: text,
            maxRotation: 0,
            autoSkip: true,
            maxTicksLimit: 8,
            // On a category axis a tick's value is the index of its label.
            callback: (value: string | number) => tickLabels.value[Number(value)] ?? value,
          },
        },
        y: { ...y, ...axis, ticks: { color: text } },
      },
    }
  }

  function levelDataset(level: LevelKind, filled: boolean) {
    const series = LEVEL_SERIES[level]
    return lineDataset(
      `${t(series.labelKey)} (%)`,
      bucketAverages(buckets.value, series.read),
      series.color,
      filled ? series.fill : undefined,
    )
  }

  return { labels, chartOptions, levelDataset }
}

/**
 * Every tyre's pressure on one chart, one line per tyre, with the pressure they should be at and
 * the one that warns: what the tyre history dialog shows.
 */
export function useTyreChart(
  buckets: Ref<StatsBucket[]>,
  grouping: Ref<StatsGrouping>,
): Ref<ChartDef> {
  const { t } = useI18n()
  const units = useUnits()
  const { labels, chartOptions } = useChartFrame(buckets, grouping)

  const tyreThresholds = useTyrePressureThresholds()
  const recommendedTyres = useRecommendedTyrePressure()

  const tyreBars = computed(() =>
    TYRE_SERIES.map((series) => ({ ...series, bars: bucketAverages(buckets.value, series.read) })),
  )

  const tyreChartData = computed(() => {
    const u = units.value
    const low = u.convert('pressure', tyreThresholds.value.lowBar)
    const { season, frontBar, rearBar } = recommendedTyres.value
    const seasonName = season ? t(`statistics.series.tyreSeason.${season}`) : null
    const recommendedLabel = (which: 'both' | 'front' | 'rear') =>
      seasonName
        ? t(`statistics.series.recommendedPressureSeason.${which}`, { season: seasonName })
        : t(`statistics.series.recommendedPressureDefault.${which}`)
    const thresholdLine = (label: string, value: number | null, color: string) => ({
      ...lineDataset(
        label,
        labels.value.map(() => value),
        color,
      ),
      borderDash: [5, 4],
      borderWidth: 1.5,
      pointRadius: 0,
      pointHoverRadius: 0,
    })
    return {
      labels: labels.value,
      datasets: [
        ...tyreBars.value.map(({ position, bars, color }) =>
          lineDataset(
            `${t(`vehicle.diagram.tyrePositionShort.${position}`)} (${u.symbol('pressure')})`,
            bars.map((bar) => (bar === null ? null : u.convert('pressure', bar))),
            color,
          ),
        ),
        // The pressure the tyres should be at, so one that needs topping up shows as a line under
        // it. One line when front and rear agree, as they do on the MG4; else one for each axle.
        ...(Math.abs(frontBar - rearBar) < 0.005
          ? [thresholdLine(recommendedLabel('both'), u.convert('pressure', frontBar), '#10b981')]
          : [
              thresholdLine(recommendedLabel('front'), u.convert('pressure', frontBar), '#10b981'),
              {
                ...thresholdLine(
                  recommendedLabel('rear'),
                  u.convert('pressure', rearBar),
                  '#14b8a6',
                ),
                borderDash: [2, 3],
              },
            ]),
        // The warning threshold across the chart, so a slow leak shows as a line closing in on it.
        thresholdLine(t('statistics.series.lowPressure'), low, '#ef4444'),
      ],
    }
  })

  // Zoomed to the readings and the two lines: a fixed 1.5 to 3.5 bar drew every tyre flat.
  const pressureOptions = computed(() => {
    const u = units.value
    const readings = tyreBars.value.flatMap((s) => s.bars).filter((b): b is number => b !== null)
    const { lowBar } = tyreThresholds.value
    const { frontBar, rearBar } = recommendedTyres.value
    const lowest = Math.min(lowBar, frontBar, rearBar, ...readings) - 0.1
    const highest = Math.max(lowBar, frontBar, rearBar, ...readings) + 0.1
    return chartOptions(
      2.3,
      true,
      roundedRange(u.convert('pressure', lowest), u.convert('pressure', highest)),
    )
  })

  return computed((): ChartDef => ({
    icon: 'gauge',
    title: t('vehicle.tyres'),
    type: 'line',
    data: tyreChartData.value,
    options: pressureOptions.value,
  }))
}

/**
 * What the daily counter adds up to per point, in the unit this drivetrain reports it in: kWh out
 * of the traction battery on a plug-in car, fuel on a plain hybrid. See utils/energy. Null until
 * the drivetrain is known, since the counter could be either.
 */
export function useDailyEnergyChart(
  buckets: Ref<StatsBucket[]>,
  grouping: Ref<StatsGrouping>,
  vehicleType: Ref<VehicleType>,
): Ref<ChartDef | null> {
  const { t } = useI18n()
  const units = useUnits()
  const { labels, chartOptions } = useChartFrame(buckets, grouping)

  return computed((): ChartDef | null => {
    const type = vehicleType.value
    if (!burnsFuel(type) && !plugsIn(type)) return null
    const u = units.value
    const onFuel = energyUnit(type) === 'litres'
    const data = bucketTotals(buckets.value, (d) => d.counterTotal).map((total) => {
      const fuel = onFuel ? litres(total) : null
      const used = fuel !== null ? u.convert('volume', fuel) : total
      return used !== null ? roundTo2(used) : null
    })
    return {
      icon: onFuel ? 'gas-pump' : 'bolt-lightning',
      title: onFuel
        ? t(`statistics.fuelChart.${grouping.value}`, { unit: u.symbol('volume') })
        : t(`statistics.energyChart.${grouping.value}`),
      type: 'bar',
      data: {
        labels: labels.value,
        datasets: [
          {
            label: onFuel ? u.symbol('volume') : t('common.kwh'),
            data,
            borderColor: '#f59e0b',
            backgroundColor: 'rgba(245,158,11,0.7)',
          },
        ],
      },
      options: chartOptions(2.6, false, { min: 0 }),
    }
  })
}

/** One level's chart, and whether the car reported any of that level in the period. */
export type LevelChart = ChartDef & {
  hasReadings: boolean
}

/**
 * The tank's or the battery's level on its own, one point per day, week or month: what the car
 * diagram's level dialog shows.
 */
export function useLevelChart(
  buckets: Ref<StatsBucket[]>,
  grouping: Ref<StatsGrouping>,
  level: Ref<LevelKind>,
): Ref<LevelChart> {
  const { t } = useI18n()
  const { labels, chartOptions, levelDataset } = useChartFrame(buckets, grouping)
  const options = computed(() => chartOptions(2.6, false, PERCENT_AXIS))

  return computed((): LevelChart => {
    const series = LEVEL_SERIES[level.value]
    const dataset = levelDataset(level.value, true)
    return {
      title: t(series.labelKey),
      icon: series.icon,
      type: 'line',
      data: { labels: labels.value, datasets: [dataset] },
      options: options.value,
      hasReadings: dataset.data.some((v) => v !== null),
    }
  })
}
