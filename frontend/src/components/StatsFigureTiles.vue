<script setup lang="ts">
import '@/assets/statTile.css'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { StatsMetric, StatsMetricId } from '@/composables/useStatsMetrics'
import type { StatsFigures } from '@/utils/statsExplorer'

// The period's main figures, each set against the stretch before it. A tile is also the button
// that puts its figure in the chart underneath.
const props = defineProps<{
  metrics: readonly StatsMetric[]
  figures: StatsFigures
  /** The equally long stretch before; null when it is not compared with or was not recorded. */
  before: StatsFigures | null
  /** Whether the page is comparing at all, so a missing stretch can say so. */
  comparing: boolean
}>()

const picked = defineModel<StatsMetricId>({ required: true })

const { t } = useI18n()

const tiles = computed(() =>
  props.metrics.map((metric) => {
    const value = metric.value(props.figures)
    const earlier = props.before ? metric.value(props.before) : null
    let note = t('tripLog.tripCount', { n: props.figures.trips }, props.figures.trips)
    let tone: 'good' | 'bad' | null = null
    if (metric.id === 'cost' && props.figures.unpriced > 0) {
      // A total that leaves charges out must say so before it is compared with anything.
      note = t('reports.unpriced', props.figures.unpriced)
    } else if (props.comparing) {
      if (value === null || !earlier) note = t('statistics.compare.none')
      else {
        const percent = Math.round((value / earlier - 1) * 100)
        note =
          percent === 0
            ? t('statistics.compare.same')
            : t('statistics.compare.change', {
                change: `${percent > 0 ? '▲' : '▼'} ${Math.abs(percent)}%`,
                before: metric.parts(earlier).value,
              })
        if (percent !== 0 && metric.better)
          tone = percent > 0 === (metric.better === 'up') ? 'good' : 'bad'
      }
    }
    return {
      id: metric.id,
      label: metric.label,
      ...(value === null ? { value: '-', unit: undefined } : metric.parts(value)),
      note,
      tone,
    }
  }),
)
</script>

<template>
  <div class="stat-tiles stats-tiles" role="group" :aria-label="t('statistics.metrics.label')">
    <button
      v-for="tile in tiles"
      :key="tile.id"
      type="button"
      class="stat-tile stats-tiles__tile"
      :aria-pressed="picked === tile.id"
      @click="picked = tile.id"
    >
      <span class="stat-tile__label">{{ tile.label }}</span>
      <span class="stat-tile__value"
        >{{ tile.value }}<small v-if="tile.unit">{{ tile.unit }}</small></span
      >
      <span class="stat-tile__note" :class="tile.tone ? `stat-tile__note--${tile.tone}` : ''">{{
        tile.note
      }}</span>
    </button>
  </div>
</template>

<style scoped>
.stats-tiles__tile {
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.stats-tiles__tile:hover {
  border-color: var(--color-text-muted);
}

.stats-tiles__tile[aria-pressed='true'] {
  border-color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 16%, var(--color-surface));
}

.stats-tiles__tile:focus-visible {
  outline: var(--focus-ring);
  outline-offset: 2px;
}
</style>
