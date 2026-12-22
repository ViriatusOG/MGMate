<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { StatsMetric } from '@/composables/useStatsMetrics'
import { formatDate } from '@/utils/format'
import type { StatsFigures, StatsPoint } from '@/utils/statsExplorer'

// The period month by month; a month's name zooms the page in to it. The period's own totals close
// the table, worked out over the whole of it rather than from the months' averages.
const props = defineProps<{
  months: readonly { point: StatsPoint; figures: StatsFigures }[]
  total: StatsFigures
  metrics: readonly StatsMetric[]
}>()

defineEmits<{ open: [point: StatsPoint] }>()

const { t } = useI18n()

// The range would say the same as the consumption beside it.
const columns = computed(() =>
  props.metrics
    .filter((metric) => metric.id !== 'range')
    .map((metric) => {
      const unit = metric.parts(0).unit
      return { metric, header: unit ? `${metric.label} (${unit})` : metric.label }
    }),
)

function cells(figures: StatsFigures) {
  return columns.value.map(({ metric }) => {
    const value = metric.value(figures)
    return value === null || !Number.isFinite(value) ? '-' : metric.parts(value).value
  })
}

const rows = computed(() =>
  props.months.map(({ point, figures }) => ({
    point,
    name: formatDate(point.range.first, { month: 'short', year: 'numeric' }),
    trips: figures.trips,
    cells: cells(figures),
  })),
)
</script>

<template>
  <section class="stats-months" :aria-label="t('statistics.months.title')">
    <h2 class="stats-months__title">{{ t('statistics.months.title') }}</h2>
    <table class="stats-months__table">
      <thead>
        <tr>
          <th scope="col">{{ t('statistics.months.month') }}</th>
          <th scope="col" class="stats-months__number">{{ t('statistics.months.trips') }}</th>
          <th
            v-for="column in columns"
            :key="column.metric.id"
            scope="col"
            class="stats-months__number"
          >
            {{ column.header }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.point.key">
          <th scope="row">
            <button type="button" class="stats-link" @click="$emit('open', row.point)">
              {{ row.name }}
            </button>
          </th>
          <td class="stats-months__number">{{ row.trips }}</td>
          <td v-for="(cell, i) in row.cells" :key="i" class="stats-months__number">{{ cell }}</td>
        </tr>
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">{{ t('statistics.months.total') }}</th>
          <td class="stats-months__number">{{ total.trips }}</td>
          <td v-for="(cell, i) in cells(total)" :key="i" class="stats-months__number">
            {{ cell }}
          </td>
        </tr>
      </tfoot>
    </table>
  </section>
</template>
