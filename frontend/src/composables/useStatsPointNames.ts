import { computed, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { DAY_MONTH, formatDate } from '@/utils/format'
import type { StatsPoint, StatsRange } from '@/utils/statsExplorer'
import type { StatsGrouping } from '@/utils/statsPeriod'

/** How a chart's points are named: short on its axis, in full in a heading or a tooltip. */
export function useStatsPointNames(
  points: Ref<readonly StatsPoint[]>,
  grouping: Ref<StatsGrouping>,
) {
  const { t } = useI18n()

  function rangeName(range: StatsRange): string {
    if (range.first.getTime() === range.last.getTime())
      return formatDate(range.first, { weekday: 'short', ...DAY_MONTH })
    if (grouping.value === 'month')
      return formatDate(range.first, { month: 'long', year: 'numeric' })
    return t('statistics.fromTo', {
      from: formatDate(range.first, DAY_MONTH),
      to: formatDate(range.last, DAY_MONTH),
    })
  }

  return computed(() => {
    const years = new Set(points.value.map((p) => p.range.first.getFullYear()))
    // Two "Jan" ticks a year apart would read the same without it.
    const year = years.size > 1 && grouping.value === 'month' ? { year: '2-digit' as const } : {}
    const tick: Intl.DateTimeFormatOptions =
      grouping.value === 'month' ? { month: 'short', ...year } : DAY_MONTH
    return points.value.map((point) => ({
      tick: formatDate(point.range.first, tick),
      name: rangeName(point.range),
    }))
  })
}
