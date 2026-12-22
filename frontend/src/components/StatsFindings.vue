<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useUnits } from '@/composables/useUnits'
import type { useConsumption } from '@/composables/useStatsMetrics'
import { formatDate, formatNumber } from '@/utils/format'
import type { StatsFinding } from '@/utils/statsFindings'

// What the period has to say for itself, in a sentence each, with a way to the graph behind it.
const props = defineProps<{
  findings: readonly StatsFinding[]
  consumption: ReturnType<typeof useConsumption>['value']
  /** How far a full battery goes at a consumption, in km; null where that means nothing. */
  rangeAt: (rate: number | null) => number | null
  /** The distance below which a trip counts as short, in km. */
  shortKm: number
}>()

const emit = defineEmits<{ open: [finding: StatsFinding] }>()

const { t } = useI18n()
const units = useUnits()

const percent = (fraction: number) => `${Math.round(fraction * 100)}%`

function weekdayName(weekday: number): string {
  // 1 January 2024 was a Monday.
  return formatDate(new Date(2024, 0, 1 + weekday), { weekday: 'long' })
}

function card(finding: StatsFinding) {
  const u = units.value
  const { id } = finding
  const say = (values: Record<string, unknown> = {}, variant = '') =>
    t(`statistics.findings.${id}.text${variant}`, values)

  switch (finding.id) {
    case 'cold': {
      // Kept on one line: a degree sign on its own at the start of the next reads oddly.
      const degrees = (v: number) =>
        u.format('temperature', v, { decimals: 0 })!.replace(' ', '\u00a0')
      const cold = props.rangeAt(finding.cold.rate)
      const mild = props.rangeAt(finding.mild.rate)
      const at = { coldAt: degrees(finding.cold.x), mildAt: degrees(finding.mild.x) }
      if (cold === null || mild === null)
        return {
          big: `+${percent(finding.cold.rate / finding.mild.rate - 1)}`,
          text: say(
            {
              cold: props.consumption.format(finding.cold.rate),
              mild: props.consumption.format(finding.mild.rate),
              ...at,
            },
            'Use',
          ),
        }
      const far = (km: number) => u.format('distance', km, { decimals: 0 })
      return { big: `−${far(mild - cold)}`, text: say({ cold: far(cold), mild: far(mild), ...at }) }
    }
    case 'shortTrips':
      return {
        big: `+${percent(finding.extra)}`,
        text: say({
          n: finding.count,
          distance: u.format('distance', props.shortKm, { decimals: 0 }),
          extra: percent(finding.extra),
        }),
      }
    case 'publicCharging':
      return {
        big: percent(finding.costShare),
        text: say({ energy: percent(finding.energyShare) }),
      }
    case 'busiestDay':
      return { big: weekdayName(finding.weekday), text: say({ share: percent(finding.share) }) }
    case 'tyre': {
      const perWeek = `${formatNumber(
        u.convert('pressure', finding.barPerWeek),
        Math.max(1, u.decimals('pressure')),
      )} ${u.symbol('pressure')}`
      return {
        big: `−${perWeek}`,
        title: t('statistics.findings.tyre.which', {
          tyre: t(`vehicle.diagram.tyrePosition.${finding.position}`),
        }),
        text: say({ perWeek }),
      }
    }
  }
}

const cards = computed(() =>
  props.findings.map((finding) => ({
    finding,
    title: t(`statistics.findings.${finding.id}.title`),
    action: t(`statistics.findings.${finding.id}.action`),
    ...card(finding),
  })),
)
</script>

<template>
  <section class="findings" :aria-label="t('statistics.findings.title')">
    <h2 class="findings__title">{{ t('statistics.findings.title') }}</h2>
    <div class="findings__grid">
      <article v-for="c in cards" :key="c.finding.id" class="stats-card findings__card">
        <h3 class="findings__name">{{ c.title }}</h3>
        <span class="findings__big">{{ c.big }}</span>
        <p class="findings__text">{{ c.text }}</p>
        <button type="button" class="stats-link" @click="emit('open', c.finding)">
          {{ c.action }}
        </button>
      </article>
    </div>
  </section>
</template>

<style scoped>
.findings__title {
  margin-bottom: 0.75rem;
  font-size: 1rem;
  font-weight: 700;
}

.findings__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
  gap: 1rem;
}

.findings__card {
  display: flex;
  flex-direction: column;
  padding: 1rem 1.1rem 0.6rem;
}

.findings__name {
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--color-text-muted);
}

.findings__big {
  margin: 0.1rem 0 0.4rem;
  font-size: 1.6rem;
  font-weight: 700;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}

.findings__text {
  flex: 1;
  margin-bottom: 0.5rem;
  font-size: 0.9rem;
}
</style>
