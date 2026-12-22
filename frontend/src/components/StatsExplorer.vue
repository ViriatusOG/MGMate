<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import StatsTimeChart, { type TimeChartPoint, type TimeSeries } from './StatsTimeChart.vue'
import type { StatsMetric } from '@/composables/useStatsMetrics'
import { useUnits } from '@/composables/useUnits'
import type { StatsFigures } from '@/utils/statsExplorer'
import type { StatsGrouping } from '@/utils/statsPeriod'
import { useMediaQuery } from '@/composables/useMediaQuery'

// The figure picked in the tiles, per day, week or month, with the stretch before it behind it.
// The day panel beside the chart comes in through the slot.
const props = defineProps<{
  metric: StatsMetric
  grouping: StatsGrouping
  points: readonly TimeChartPoint[]
  figures: readonly StatsFigures[]
  /** The figures of each point's counterpart in the stretch before; null when not compared. */
  before: readonly StatsFigures[] | null
  /** How many days earlier that counterpart lies. */
  daysBefore: number
  selected: number | null
}>()

const pointer = defineModel<number | null>('pointer', { required: true })
defineEmits<{ select: [index: number]; zoom: [from: number, to: number]; escape: [] }>()
defineSlots<{ default(): unknown }>()

const { t } = useI18n()
const units = useUnits()
const touch = useMediaQuery('(hover: none)')
const isPhone = useMediaQuery('(width <= 767px)')

const HOME = 'var(--stats-1)'
const AWAY = 'var(--stats-2)'
const BEFORE = 'var(--stats-before)'

function finite(value: number | null): number | null {
  return value !== null && Number.isFinite(value) ? value : null
}

const values = computed(() => props.figures.map((f) => finite(props.metric.value(f))))
const earlier = computed(() => props.before?.map((f) => finite(props.metric.value(f))) ?? null)

const isCost = computed(() => props.metric.id === 'cost')
// What the car promises on a full battery, beside what the driving came to.
const carSays = computed(() =>
  props.metric.id === 'range'
    ? props.figures.map((f) =>
        f.carRangeKm === null ? null : units.value.convert('distance', f.carRangeKm),
      )
    : null,
)
// On a car whose range is only ever the car's own word, that line is the figure itself.
const twoRanges = computed(
  () => carSays.value !== null && carSays.value.some((v, i) => v !== null && v !== values.value[i]),
)

const series = computed<TimeSeries[]>(() => {
  const list: TimeSeries[] = []
  if (isCost.value) {
    const home = props.figures.map((f) => f.homeCost)
    list.push(
      { kind: 'bars', values: home, color: HOME },
      { kind: 'bars', values: props.figures.map((f) => f.awayCost), on: home, color: AWAY },
    )
  } else if (props.metric.bars) list.push({ kind: 'bars', values: values.value, color: HOME })
  if (earlier.value)
    list.push(
      props.metric.bars
        ? { kind: 'marks', values: earlier.value, color: BEFORE }
        : { kind: 'line', values: earlier.value, color: BEFORE, dashed: true },
    )
  if (twoRanges.value) list.push({ kind: 'line', values: carSays.value!, color: AWAY })
  if (!props.metric.bars) list.push({ kind: 'line', values: values.value, color: HOME, dots: true })
  return list
})

const title = computed(() => t(`statistics.per.${props.grouping}`, { figure: props.metric.label }))
const beforeName = computed(() => t('statistics.compare.before', props.daysBefore))

interface Row {
  key: string
  color: string
  style: 'box' | 'line' | 'dashed'
  name: string
  value: (index: number) => string
}

const rows = computed<Row[]>(() => {
  const text = (list: readonly (number | null)[]) => (index: number) => {
    const value = list[index] ?? null
    if (value !== null) return props.metric.text(value)
    return t(isCost.value ? 'statistics.day.noPrice' : 'statistics.compare.noTrips')
  }
  const style = props.metric.bars ? 'box' : 'line'
  const list: Row[] = []
  if (isCost.value) {
    list.push(
      {
        key: 'home',
        color: HOME,
        style,
        name: t('statistics.cost.home'),
        value: (i) => props.metric.text(props.figures[i]!.homeCost),
      },
      {
        key: 'away',
        color: AWAY,
        style,
        name: t('statistics.cost.away'),
        value: (i) => props.metric.text(props.figures[i]!.awayCost),
      },
    )
  } else {
    list.push({
      key: 'now',
      color: HOME,
      style,
      name: t(twoRanges.value ? 'statistics.range.yours' : 'statistics.compare.now'),
      value: text(values.value),
    })
  }
  if (twoRanges.value)
    list.push({
      key: 'car',
      color: AWAY,
      style,
      name: t('statistics.range.car'),
      value: text(carSays.value!),
    })
  if (earlier.value)
    list.push({
      key: 'before',
      color: BEFORE,
      style: props.metric.bars ? 'line' : 'dashed',
      name: beforeName.value,
      value: text(earlier.value),
    })
  return list
})

const keyClass = (row: Row) => ({
  'stats-key--line': row.style !== 'box',
  'stats-key--dashed': row.style === 'dashed',
})

function describe(index: number): string {
  const said = rows.value.map((row) => `${row.name} ${row.value(index)}`).join(', ')
  return `${props.points[index]?.name ?? ''}: ${said}`
}
</script>

<template>
  <section class="stats-card explorer" :aria-label="title">
    <div class="explorer__chart">
      <div class="stats-card__head">
        <h2 class="card-title">{{ title }}</h2>
        <div class="stats-legend">
          <span v-for="row in rows" :key="row.key">
            <span
              class="stats-key"
              :class="keyClass(row)"
              :style="{ '--key': row.color }"
              aria-hidden="true"
            />{{ row.name }}
          </span>
        </div>
      </div>
      <StatsTimeChart
        v-model:pointer="pointer"
        :label="t('statistics.explorer.label', { figure: title })"
        :points="points"
        :series="series"
        :format-tick="metric.tick"
        :describe="describe"
        :height="isPhone ? 240 : 320"
        :from-zero="metric.bars"
        :selected="selected"
        zoomable
        @select="(index) => $emit('select', index)"
        @zoom="(from, to) => $emit('zoom', from, to)"
        @escape="$emit('escape')"
      >
        <template #tooltip="{ index }">
          <div class="explorer__when">{{ points[index]?.name }}</div>
          <div v-for="row in rows" :key="row.key" class="explorer__row">
            <span class="stats-key" :class="keyClass(row)" :style="{ '--key': row.color }" /><b>{{
              row.value(index)
            }}</b>
            <span class="explorer__name">{{ row.name }}</span>
          </div>
        </template>
      </StatsTimeChart>
      <p class="stats-hint">
        {{ t(touch ? 'statistics.explorer.hintTouch' : 'statistics.explorer.hint') }}
      </p>
    </div>
    <div class="explorer__day"><slot /></div>
  </section>
</template>

<style scoped>
.explorer {
  display: grid;
  height: auto;
  grid-template-columns: minmax(0, 1fr);
  gap: 1rem;
}

.explorer__day {
  min-width: 0;
  padding-top: 1rem;
  border-top: 1px solid var(--color-border);
}

@media (width >= 1200px) {
  .explorer {
    grid-template-columns: minmax(0, 1fr) 20rem;
    gap: 1.25rem;
  }

  .explorer__day {
    padding-top: 0;
    padding-left: 1.25rem;
    border-top: 0;
    border-left: 1px solid var(--color-border);
  }
}

.explorer__when,
.explorer__name {
  color: var(--color-text-muted);
}

.explorer__row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.explorer__row b {
  font-variant-numeric: tabular-nums;
}
</style>
