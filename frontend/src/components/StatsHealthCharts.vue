<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import CardInfoWrap from './CardInfoWrap.vue'
import StatsTimeChart, {
  type TimeChartLevel,
  type TimeChartPoint,
  type TimeSeries,
} from './StatsTimeChart.vue'
import {
  useRecommendedTyrePressure,
  useTyrePressureThresholds,
} from '@/composables/useTyrePressureThresholds'
import { useUnits } from '@/composables/useUnits'
import type { DailyStat } from '@/services/vehicleApi'
import type { StatsChartId } from '@/stores/settingsShared'
import { formatNumber } from '@/utils/format'
import { bucketAverages, bucketMaxes, bucketMins } from '@/utils/statistics'
import { TYRE_POSITIONS, TYRE_READINGS, type TyrePosition } from '@/utils/statsFindings'
import type { StatsGrouping } from '@/utils/statsPeriod'

// The car's own readings over the period: tyres, 12V battery, temperature and charge level. They
// share the page's pointer, so a day pointed at in any chart reads the same day in all of them.
const props = defineProps<{
  /** Which charts, in the order the layout has them. */
  charts: readonly StatsChartId[]
  points: readonly TimeChartPoint[]
  /** The daily readings each point stands for. */
  days: readonly DailyStat[][]
  grouping: StatsGrouping
  selected: number | null
}>()

const pointer = defineModel<number | null>('pointer', { required: true })
/** The tyres left out of the chart. */
const hiddenTyres = defineModel<TyrePosition[]>('hiddenTyres', { required: true })
defineEmits<{ select: [index: number] }>()

const { t } = useI18n()
const units = useUnits()
const thresholds = useTyrePressureThresholds()
const recommended = useRecommendedTyrePressure()

const COLORS = ['var(--stats-1)', 'var(--stats-2)', 'var(--stats-3)', 'var(--stats-4)']
const RECOMMENDED = 'var(--color-success-text)'
const WARNING = 'var(--color-danger-text)'

type Values = (number | null)[]
const buckets = computed(() => props.days.map((days) => ({ days: [...days] })))
const averages = (read: (day: DailyStat) => number | null) => bucketAverages(buckets.value, read)
const convertAll = (values: Values, convert: (v: number) => number): Values =>
  values.map((v) => (v === null ? null : convert(v)))
const hasAny = (values: Values) => values.some((v) => v !== null)

// What the line above a chart reads while nothing is pointed at: the newest point with a reading.
function at(...lists: Values[]): number | null {
  if (pointer.value !== null && pointer.value < props.points.length) return pointer.value
  for (let i = props.points.length - 1; i >= 0; i--)
    if (lists.some((list) => (list[i] ?? null) !== null)) return i
  return null
}

const bar = (value: number) => units.value.convert('pressure', value)
const pressureDecimals = computed(() => Math.max(1, units.value.decimals('pressure')))

const tyres = computed(() =>
  TYRE_POSITIONS.map((position, i) => ({
    position,
    color: COLORS[i]!,
    values: convertAll(averages(TYRE_READINGS[position]), bar),
    shown: !hiddenTyres.value.includes(position),
  })),
)
const tyreAt = computed(() => at(...tyres.value.map((tyre) => tyre.values)))
const tyreButtons = computed(() =>
  tyres.value.map(({ position, color, shown, values }) => {
    const value = tyreAt.value === null ? null : (values[tyreAt.value] ?? null)
    return {
      position,
      color,
      shown,
      name: t(`vehicle.diagram.tyrePosition.${position}`),
      value: value === null ? '-' : formatNumber(value, pressureDecimals.value),
    }
  }),
)
const tyreLevels = computed<TimeChartLevel[]>(() => {
  const { season, frontBar, rearBar } = recommended.value
  const named = (which: 'both' | 'front' | 'rear') =>
    season
      ? t(`statistics.series.recommendedPressureSeason.${which}`, {
          season: t(`statistics.series.tyreSeason.${season}`),
        })
      : t(`statistics.series.recommendedPressureDefault.${which}`)
  const warning = {
    value: bar(thresholds.value.lowBar),
    label: t('statistics.series.lowPressure'),
    color: WARNING,
  }
  // One line when front and rear agree, as they do on the MG4; else one for each axle.
  if (Math.abs(frontBar - rearBar) < 0.005)
    return [{ value: bar(frontBar), label: named('both'), color: RECOMMENDED }, warning]
  return [
    { value: bar(frontBar), label: named('front'), color: RECOMMENDED },
    { value: bar(rearBar), label: named('rear'), color: RECOMMENDED },
    warning,
  ]
})

function toggleTyre(position: TyrePosition) {
  const hidden = hiddenTyres.value.includes(position)
    ? hiddenTyres.value.filter((p) => p !== position)
    : [...hiddenTyres.value, position]
  // Switching the last one off would leave an empty chart, so that brings all four back.
  hiddenTyres.value = hidden.length === TYRE_POSITIONS.length ? [] : hidden
}

const voltage = computed(() => ({
  low: bucketMins(buckets.value, (d) => d.batteryVoltageMin ?? d.batteryVoltage),
  average: averages((d) => d.batteryVoltage),
  high: bucketMaxes(buckets.value, (d) => d.batteryVoltageMax ?? d.batteryVoltage),
}))

const degrees = (v: number) => units.value.convert('temperature', v)
const temperature = computed(() => ({
  low: convertAll(
    bucketMins(buckets.value, (d) => d.exteriorTemperatureMin ?? d.exteriorTemperature),
    degrees,
  ),
  average: convertAll(
    averages((d) => d.exteriorTemperature ?? null),
    degrees,
  ),
  high: convertAll(
    bucketMaxes(buckets.value, (d) => d.exteriorTemperatureMax ?? d.exteriorTemperature),
    degrees,
  ),
  inside: convertAll(
    averages((d) => d.interiorTemperature ?? null),
    degrees,
  ),
}))

const levels = computed(() => ({
  battery: averages((d) => d.evSocPercent),
  fuel: averages((d) => d.fuelLevelPercent),
}))

interface HealthChart {
  id: StatsChartId
  icon: string
  title: string
  description: string
  series: TimeSeries[]
  levels: TimeChartLevel[]
  minSpan: number
  readout: { big: string; text: string } | null
  legend: { name: string; color: string }[]
}

function numberAt(values: Values, index: number | null, decimals: number): string {
  const value = index === null ? null : (values[index] ?? null)
  return value === null ? '-' : formatNumber(value, decimals)
}

const defs = computed<Partial<Record<StatsChartId, HealthChart | null>>>(() => {
  const u = units.value
  const v = voltage.value
  const vAt = at(v.average, v.low)
  const c = temperature.value
  const cAt = at(c.average)
  const { battery, fuel } = levels.value
  const lAt = at(battery, fuel)
  const degree = u.symbol('temperature')
  const inside = cAt === null ? null : (c.inside[cAt] ?? null)
  const percent = (values: Values) => `${numberAt(values, lAt, 0)}%`

  return {
    tyreChart: tyres.value.some((tyre) => hasAny(tyre.values))
      ? {
          id: 'tyreChart',
          icon: 'gauge',
          title: `${t('vehicle.tyres')} (${u.symbol('pressure')})`,
          description: t('statistics.chartDesc.tyreChart', {
            low: u.measure('pressure', 2)!.value,
            high: u.measure('pressure', 3)!.value,
            unit: u.symbol('pressure'),
          }),
          series: tyres.value
            .filter((tyre) => tyre.shown)
            .map((tyre) => ({ kind: 'line', values: tyre.values, color: tyre.color })),
          levels: tyreLevels.value,
          minSpan: 0,
          readout: null,
          legend: [],
        }
      : null,
    voltage12vChart: hasAny(v.average)
      ? {
          id: 'voltage12vChart',
          icon: 'car-battery',
          title: t('statistics.voltage12vChart'),
          description: t('statistics.chartDesc.voltage12vChart'),
          series: [
            { kind: 'band', low: v.low, high: v.high, color: COLORS[1]! },
            { kind: 'line', values: v.low, color: COLORS[1]!, dashed: true },
            { kind: 'line', values: v.average, color: COLORS[1]! },
          ],
          levels: [],
          minSpan: 2,
          readout: {
            big: `${numberAt(v.low, vAt, 2)} V`,
            text: t('statistics.health.voltage', {
              average: numberAt(v.average, vAt, 2),
              high: numberAt(v.high, vAt, 2),
            }),
          },
          legend: [],
        }
      : null,
    temperatureChart: hasAny(c.average)
      ? {
          id: 'temperatureChart',
          icon: 'temperature-half',
          title: t('statistics.temperatureChart', { unit: degree }),
          description: t('statistics.chartDesc.temperatureChart'),
          series: [
            { kind: 'band', low: c.low, high: c.high, color: COLORS[0]! },
            { kind: 'line', values: c.average, color: COLORS[0]! },
          ],
          levels: [],
          minSpan: 8,
          readout: {
            big: `${numberAt(c.average, cAt, 0)} ${degree}`,
            text: [
              t('statistics.health.outside', {
                low: numberAt(c.low, cAt, 0),
                high: numberAt(c.high, cAt, 0),
                unit: degree,
              }),
              inside === null
                ? null
                : t('statistics.health.inside', { value: formatNumber(inside, 0), unit: degree }),
            ]
              .filter(Boolean)
              .join(' '),
          },
          legend: [],
        }
      : null,
    evChart: hasAny(battery)
      ? {
          id: 'evChart',
          icon: 'bolt',
          title: `${t('vehicle.evSoc')} (%)`,
          description: t('statistics.chartDesc.evChart'),
          series: [{ kind: 'line', values: battery, color: COLORS[3]! }],
          levels: [],
          minSpan: 20,
          readout: { big: percent(battery), text: t('statistics.health.average') },
          legend: [],
        }
      : null,
    hybridSocChart:
      hasAny(battery) || hasAny(fuel)
        ? {
            id: 'hybridSocChart',
            icon: 'wave-square',
            title: `${t('statistics.hybridSocChart')} (%)`,
            description: t('statistics.chartDesc.hybridSocChart'),
            series: [
              { kind: 'line', values: battery, color: COLORS[3]! },
              { kind: 'line', values: fuel, color: COLORS[0]! },
            ],
            levels: [],
            minSpan: 20,
            readout: {
              big: percent(battery),
              text: t('statistics.health.levels', { fuel: percent(fuel) }),
            },
            legend: [
              { name: t('vehicle.evSoc'), color: COLORS[3]! },
              { name: t('vehicle.fuel'), color: COLORS[0]! },
            ],
          }
        : null,
  }
})

const shown = computed(() =>
  props.charts.map((id) => defs.value[id]).filter((def): def is HealthChart => !!def),
)

const when = computed(() => {
  if (pointer.value !== null && pointer.value < props.points.length)
    return props.points[pointer.value]!.name
  const last = props.points[props.points.length - 1]
  return last ? t(`statistics.health.latest.${props.grouping}`, { when: last.name }) : ''
})

function describe(def: HealthChart, index: number): string {
  const name = props.points[index]?.name ?? ''
  if (def.readout) return `${name}: ${def.readout.big} ${def.readout.text}`
  return `${name}: ${tyreButtons.value
    .filter((tyre) => tyre.shown)
    .map((tyre) => `${tyre.name} ${tyre.value}`)
    .join(', ')}`
}
</script>

<template>
  <section v-if="shown.length > 0" class="health" :aria-label="t('statistics.sections.health')">
    <div class="health__head">
      <h2 class="health__title">{{ t('statistics.sections.health') }}</h2>
      <span class="health__when">{{ when }}</span>
    </div>
    <div class="health__grid">
      <CardInfoWrap
        v-for="def in shown"
        :key="def.id"
        :title="def.title"
        :description="def.description"
      >
        <div class="stats-card" :data-chart="def.id">
          <div class="stats-card__head">
            <h3 class="card-title"><font-awesome-icon :icon="def.icon" /> {{ def.title }}</h3>
            <div v-if="def.legend.length > 0" class="stats-legend">
              <span v-for="entry in def.legend" :key="entry.name">
                <span
                  class="stats-key stats-key--line"
                  :style="{ '--key': entry.color }"
                  aria-hidden="true"
                />{{ entry.name }}
              </span>
            </div>
          </div>
          <p v-if="def.readout" class="stats-readout">
            <strong>{{ def.readout.big }}</strong>
            {{ def.readout.text }}
          </p>
          <div v-else class="health__tyres">
            <button
              v-for="tyre in tyreButtons"
              :key="tyre.position"
              type="button"
              class="health__tyre"
              :aria-pressed="tyre.shown"
              @click="toggleTyre(tyre.position)"
            >
              <span class="health__key" :style="{ '--key': tyre.color }" aria-hidden="true" />
              <span class="health__tyre-name">{{ tyre.name }}</span>
              <b>{{ tyre.value }}</b>
            </button>
          </div>
          <StatsTimeChart
            v-model:pointer="pointer"
            :label="def.title"
            :points="points"
            :series="def.series"
            :levels="def.levels"
            :min-span="def.minSpan"
            :format-tick="(value, decimals) => formatNumber(value, decimals)"
            :describe="(index) => describe(def, index)"
            :selected="selected"
            @select="(index) => $emit('select', index)"
          />
        </div>
      </CardInfoWrap>
    </div>
  </section>
</template>

<style scoped>
.health__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.1rem 1rem;
  margin-bottom: 0.75rem;
}

.health__title {
  font-size: 1rem;
  font-weight: 700;
}

.health__when {
  font-size: 0.85rem;
  color: var(--color-text-muted);
}

.health__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr));
  gap: 1rem;
}

.health__tyres {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.4rem;
  min-height: 4.2rem;
  margin-bottom: 0.75rem;
}

.health__tyre {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  min-width: 0;
  min-height: 2rem;
  padding: 0.25rem 0.5rem;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: none;
  color: var(--color-text);
  font-size: 0.8rem;
  text-align: left;
  cursor: pointer;
}

.health__tyre:hover {
  border-color: var(--color-text-muted);
}

.health__tyre[aria-pressed='false'] {
  color: var(--color-text-muted);
}

.health__tyre b {
  font-variant-numeric: tabular-nums;
}

.health__tyre-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.health__key {
  flex: none;
  width: 12px;
  height: 12px;
  border: 2px solid var(--key);
  border-radius: 3px;
  background: var(--key);
}

.health__tyre[aria-pressed='false'] .health__key {
  background: none;
}

@media (pointer: coarse) {
  .health__tyre {
    min-height: 2.75rem;
  }
}
</style>
