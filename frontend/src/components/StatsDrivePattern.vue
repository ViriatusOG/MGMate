<script lang="ts">
/** A two-hour block of a weekday, 0 for Monday and 0 for midnight to 2:00. */
export interface PatternCell {
  weekday: number
  block: number
}

export const BLOCK_HOURS = 2
</script>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { useConsumption } from '@/composables/useStatsMetrics'
import { useUnits } from '@/composables/useUnits'
import { formatDate, formatHour } from '@/utils/format'
import { addUp, type StatsTrip } from '@/utils/statsExplorer'

// The week as a grid of two-hour blocks, darker or lighter by how many trips set off in each.
// Picking one shows its trips in the chart beside it.
const props = defineProps<{
  trips: readonly StatsTrip[]
  consumption: ReturnType<typeof useConsumption>['value']
}>()

const picked = defineModel<PatternCell | null>({ required: true })

const { t } = useI18n()
const units = useUnits()

const BLOCKS = 24 / BLOCK_HOURS

const hovered = ref<PatternCell | null>(null)

const weekdayName = (weekday: number, style: 'short' | 'long' = 'short') =>
  // 1 January 2024 was a Monday.
  formatDate(new Date(2024, 0, 1 + weekday), { weekday: style })

const same = (a: PatternCell | null, b: PatternCell) =>
  a?.weekday === b.weekday && a.block === b.block

// A drive the gateway missed was only found at its end: when it left is anyone's guess.
const known = computed(() => props.trips.filter((trip) => trip.startKnown))
const tripsIn = (cell: PatternCell) =>
  known.value.filter(
    (trip) => trip.weekday === cell.weekday && Math.floor(trip.hour / BLOCK_HOURS) === cell.block,
  )

function blockName({ block }: PatternCell): string {
  return t('statistics.fromTo', {
    from: formatHour(block * BLOCK_HOURS),
    to: formatHour(((block + 1) * BLOCK_HOURS) % 24),
  })
}

const rows = computed(() => {
  const counts = Array.from({ length: 7 }, () => Array.from({ length: BLOCKS }, () => 0))
  for (const trip of known.value) counts[trip.weekday]![Math.floor(trip.hour / BLOCK_HOURS)]!++
  const most = Math.max(1, ...counts.flat())
  return counts.map((blocks, weekday) => ({
    weekday,
    name: weekdayName(weekday),
    cells: blocks.map((count, block) => {
      const cell = { weekday, block }
      return {
        cell,
        count,
        shade: count === 0 ? 0 : Math.min(4, 1 + Math.floor((count / most) * 3.99)),
        label: `${weekdayName(weekday, 'long')} ${blockName(cell)}, ${t('tripLog.tripCount', { n: count }, count)}`,
      }
    }),
  }))
})

const busiest = computed<PatternCell | null>(() => {
  let best: { cell: PatternCell; count: number } | null = null
  for (const row of rows.value)
    for (const { cell, count } of row.cells) if (count > (best?.count ?? 0)) best = { cell, count }
  return best?.cell ?? null
})

const readout = computed(() => {
  const cell = hovered.value ?? picked.value
  if (cell) {
    const trips = tripsIn(cell)
    const { km, rate } = addUp(trips, [], [])
    return {
      big: t('tripLog.tripCount', { n: trips.length }, trips.length),
      text: [
        `${weekdayName(cell.weekday)} ${blockName(cell)}`,
        trips.length > 0
          ? t('statistics.pattern.average', {
              distance: units.value.format('distance', km / trips.length),
            })
          : null,
        rate !== null ? props.consumption.format(rate) : null,
      ]
        .filter(Boolean)
        .join(' · '),
    }
  }
  if (!busiest.value) return { big: '-', text: t('statistics.pattern.none') }
  return {
    big: `${weekdayName(busiest.value.weekday)} ${formatHour(busiest.value.block * BLOCK_HOURS)}`,
    text: t('statistics.pattern.busiest'),
  }
})

function pick(cell: PatternCell) {
  picked.value = same(picked.value, cell) ? null : cell
}
</script>

<template>
  <section class="stats-card" :aria-label="t('statistics.pattern.title')">
    <div class="stats-card__head pattern__head">
      <h3 class="card-title">{{ t('statistics.pattern.title') }}</h3>
    </div>
    <p class="stats-readout">
      <strong>{{ readout.big }}</strong>
      {{ readout.text }}
    </p>
    <div class="pattern">
      <div v-for="row in rows" :key="row.weekday" class="pattern__row">
        <span class="pattern__day" aria-hidden="true">{{ row.name }}</span>
        <button
          v-for="c in row.cells"
          :key="c.cell.block"
          type="button"
          class="pattern__cell"
          :class="`pattern__cell--${c.shade}`"
          :aria-label="c.label"
          :aria-pressed="same(picked, c.cell)"
          :disabled="c.count === 0"
          @pointerenter="hovered = c.cell"
          @pointerleave="hovered = null"
          @focus="hovered = c.cell"
          @blur="hovered = null"
          @click="pick(c.cell)"
        />
      </div>
      <div class="pattern__row pattern__hours" aria-hidden="true">
        <span />
        <span v-for="h in 6" :key="h">{{ formatHour((h - 1) * 4) }}</span>
      </div>
    </div>
    <div class="pattern__scale" aria-hidden="true">
      <span>{{ t('statistics.pattern.fewer') }}</span>
      <span v-for="shade in 5" :key="shade" :class="`pattern__cell--${shade - 1}`" />
      <span>{{ t('statistics.pattern.more') }}</span>
    </div>
  </section>
</template>

<style scoped>
.pattern__head {
  min-height: 2.6rem;
}

.pattern {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.pattern__row {
  display: grid;
  grid-template-columns: 2.4rem repeat(12, minmax(0, 1fr));
  gap: 2px;
  align-items: center;
}

.pattern__day {
  font-size: 0.78rem;
  color: var(--color-text-muted);
}

.pattern__hours {
  grid-template-columns: 2.4rem repeat(6, minmax(0, 1fr));
  font-size: 0.72rem;
  color: var(--color-text-muted);
}

.pattern__cell {
  min-width: 0;
  height: 2.2rem;
  padding: 0;
  border: 2px solid transparent;
  border-radius: 4px;
  background-clip: border-box;
  cursor: pointer;
}

.pattern__cell:disabled {
  cursor: default;
}

.pattern__cell[aria-pressed='true'] {
  border-color: var(--color-text);
}

.pattern__cell:focus-visible {
  outline: var(--focus-ring);
  outline-offset: 1px;
}

.pattern__cell:not(:disabled):hover {
  border-color: var(--color-text-muted);
}

.pattern__cell--0 {
  background-color: var(--stats-heat-0);
}

.pattern__cell--1 {
  background-color: var(--stats-heat-1);
}

.pattern__cell--2 {
  background-color: var(--stats-heat-2);
}

.pattern__cell--3 {
  background-color: var(--stats-heat-3);
}

.pattern__cell--4 {
  background-color: var(--stats-heat-4);
}

.pattern__scale {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 0.75rem;
  font-size: 0.8rem;
  color: var(--color-text-muted);
}

.pattern__scale > [class] {
  width: 14px;
  height: 14px;
  border-radius: 3px;
}
</style>
