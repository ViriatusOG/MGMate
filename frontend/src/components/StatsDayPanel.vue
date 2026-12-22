<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useUnits } from '@/composables/useUnits'
import type { useConsumption } from '@/composables/useStatsMetrics'
import { DAY_MONTH, formatDate, formatNumber, formatTime } from '@/utils/format'
import type { StatsCharge, StatsFigures, StatsTrip } from '@/utils/statsExplorer'
import { formatMoney, type Currency } from '@/utils/tariff'

// The day, week or month picked in the chart: its trips and charges in the order they happened.
const props = defineProps<{
  title: string
  /** More than one day: each line then says which day it was, and the stretch can be opened. */
  severalDays: boolean
  /** What opening the stretch is called: "this week" or "this month". */
  zoomLabel: string
  figures: StatsFigures
  trips: readonly StatsTrip[]
  charges: readonly StatsCharge[]
  consumption: ReturnType<typeof useConsumption>['value']
  currency: Currency
  routeName: (trip: StatsTrip) => string
  hasEarlier: boolean
  hasLater: boolean
}>()

defineEmits<{ move: [by: -1 | 1]; zoom: [] }>()

const { t } = useI18n()
const units = useUnits()

const SHOWN = 6
const showAll = ref(false)
watch(
  () => props.title,
  () => (showAll.value = false),
)

const summary = computed(() => {
  const { trips, km, used, rate } = props.figures
  if (trips === 0) return t('statistics.day.notDriven')
  const parts = [units.value.format('distance', km)]
  if (used !== null)
    parts.push(
      props.consumption.onFuel
        ? units.value.format('volume', used)
        : `${formatNumber(used, 1)} ${t('common.kwh')}`,
    )
  if (rate !== null) parts.push(props.consumption.format(rate))
  return parts.join(' · ')
})

interface Line {
  key: string
  at: number
  title: string
  detail: string
  value: string | null
  unit?: string
}

function when(start: Date, known = true): string {
  const time = known ? formatTime(start) : null
  const day = props.severalDays ? formatDate(start, { weekday: 'short', ...DAY_MONTH }) : null
  return [day, time].filter(Boolean).join(', ')
}

const lines = computed<Line[]>(() => {
  const u = units.value
  const trips = props.trips.map((trip): Line => {
    const rate = trip.rate === null ? null : props.consumption.convert(trip.rate)
    return {
      key: `trip-${trip.entry.id}`,
      at: trip.start.getTime(),
      title: props.routeName(trip),
      detail: [
        when(trip.start, trip.startKnown),
        u.format('distance', trip.km),
        u.format('temperature', trip.temperature, { decimals: 0 }),
      ]
        .filter(Boolean)
        .join(' · '),
      value:
        rate === null || !Number.isFinite(rate)
          ? null
          : formatNumber(rate, props.consumption.decimals === 0 ? 0 : 1),
      unit: props.consumption.unit,
    }
  })
  const charges = props.charges.map((item): Line => {
    const { charge, start, atHome, kwh, cost } = item
    const from = charge.socStartPercent
    const to = charge.socEndPercent
    return {
      key: `charge-${charge.id}`,
      at: start.getTime(),
      title: t(atHome ? 'statistics.day.chargedHome' : 'statistics.day.chargedAway'),
      detail: [
        when(start),
        from !== null && to !== null
          ? t('statistics.day.level', { from: Math.round(from), to: Math.round(to) })
          : null,
        kwh !== null ? `${formatNumber(kwh, 1)} ${t('common.kwh')}` : null,
      ]
        .filter(Boolean)
        .join(' · '),
      value: cost === null ? t('statistics.day.noPrice') : formatMoney(cost, props.currency),
    }
  })
  return [...trips, ...charges].sort((a, b) => a.at - b.at)
})
const shown = computed(() => (showAll.value ? lines.value : lines.value.slice(0, SHOWN)))
</script>

<template>
  <div class="day-panel">
    <div class="day-panel__head">
      <h3 class="day-panel__title" aria-live="polite">{{ title }}</h3>
      <button
        type="button"
        class="btn btn-sm btn-outline-secondary day-panel__step"
        :aria-label="t('statistics.day.earlier')"
        :disabled="!hasEarlier"
        @click="$emit('move', -1)"
      >
        <font-awesome-icon icon="chevron-left" />
      </button>
      <button
        type="button"
        class="btn btn-sm btn-outline-secondary day-panel__step"
        :aria-label="t('statistics.day.later')"
        :disabled="!hasLater"
        @click="$emit('move', 1)"
      >
        <font-awesome-icon icon="chevron-right" />
      </button>
    </div>
    <p class="day-panel__summary">{{ summary }}</p>

    <ul v-if="lines.length > 0" class="day-panel__list">
      <li v-for="line in shown" :key="line.key" class="day-panel__line">
        <div class="day-panel__what">
          <span class="day-panel__name">{{ line.title }}</span>
          <span class="day-panel__detail">{{ line.detail }}</span>
        </div>
        <span v-if="line.value !== null" class="day-panel__value"
          >{{ line.value }} <small v-if="line.unit">{{ line.unit }}</small></span
        >
      </li>
    </ul>
    <p v-else class="day-panel__summary">{{ t('statistics.day.nothing') }}</p>

    <button
      v-if="lines.length > SHOWN"
      type="button"
      class="stats-link"
      :aria-expanded="showAll"
      @click="showAll = !showAll"
    >
      {{
        showAll ? t('statistics.day.fewer') : t('statistics.day.more', { n: lines.length - SHOWN })
      }}
    </button>
    <button v-if="severalDays" type="button" class="stats-link" @click="$emit('zoom')">
      {{ zoomLabel }}
    </button>
  </div>
</template>

<style scoped>
.day-panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.day-panel__head {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.day-panel__title {
  flex: 1;
  min-width: 0;
  font-size: 1rem;
  font-weight: 700;
}

.day-panel__step {
  min-width: 2.5rem;
  min-height: 2.5rem;
  justify-content: center;
}

.day-panel__summary {
  margin: 0.15rem 0 0.6rem;
  font-size: 0.82rem;
  color: var(--color-text-muted);
}

.day-panel__list {
  list-style: none;
}

.day-panel__line {
  display: flex;
  align-items: baseline;
  gap: 0.6rem;
  padding: 0.5rem 0;
  border-top: 1px solid var(--color-border);
}

.day-panel__what {
  flex: 1;
  min-width: 0;
}

.day-panel__name {
  display: block;
  overflow-wrap: anywhere;
  font-size: 0.9rem;
  font-weight: 600;
}

.day-panel__detail {
  display: block;
  font-size: 0.8rem;
  color: var(--color-text-muted);
}

.day-panel__value {
  flex: none;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.day-panel__value small {
  font-weight: 400;
  color: var(--color-text-muted);
}
</style>
