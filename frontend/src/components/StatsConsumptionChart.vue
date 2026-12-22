<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useElementWidth } from '@/composables/useElementWidth'
import { useMediaQuery } from '@/composables/useMediaQuery'
import type { useConsumption } from '@/composables/useStatsMetrics'
import { useUnits } from '@/composables/useUnits'
import { dotPath, linePath, roundAxis, tickDecimals } from '@/utils/chartShapes'
import { DAY_MONTH, formatDate, formatNumber, formatTime } from '@/utils/format'
import { addUp, type StatsTrip } from '@/utils/statsExplorer'
import {
  factorDots,
  typicalCurve,
  valueAt,
  type FactorDot,
  type StatsFactor,
} from '@/utils/statsFindings'
import type { Quantity } from '@/utils/units'

// Every trip as a dot, its consumption against the temperature, the speed or its length, with the
// typical value along it. Pointing reads off a trip, or the typical value where there is none.
const props = defineProps<{
  trips: readonly StatsTrip[]
  consumption: ReturnType<typeof useConsumption>['value']
  rangeAt: (rate: number | null) => number | null
  routeName: (trip: StatsTrip) => string
  /** Only these trips stand out, the rest are faded: what was picked in the week's pattern. */
  only: ((trip: StatsTrip) => boolean) | null
  /** What `only` stands for, for the button that lets go of it. */
  onlyName: string | null
}>()

const factor = defineModel<StatsFactor>('factor', { required: true })
defineEmits<{ clear: [] }>()

const { t } = useI18n()
const units = useUnits()
const isPhone = useMediaQuery('(width <= 767px)')
const touch = useMediaQuery('(hover: none)')

const FACTORS: readonly StatsFactor[] = ['temperature', 'speed', 'length']
const QUANTITY: Record<StatsFactor, Quantity> = {
  temperature: 'temperature',
  speed: 'speed',
  length: 'distance',
}
// Trip lengths bunch up at the short end, so theirs is a scale of doublings.
const LENGTH_TICKS = [1, 2, 5, 10, 20, 50, 100, 200, 500]

const TOP = 12
const RIGHT = 12
const BOTTOM = 26
const LEFT = 42
const REACH = 20

const frame = ref<HTMLElement | null>(null)
const width = useElementWidth(frame)
const height = computed(() => (isPhone.value ? 260 : 320))
const base = computed(() => height.value - BOTTOM)

const onLog = computed(() => factor.value === 'length')
const dots = computed(() => factorDots(props.trips, factor.value, props.consumption.onFuel))
const curve = computed(() => typicalCurve(dots.value))

const inUnit = (x: number) => units.value.convert(QUANTITY[factor.value], x)
const scale = (x: number) => (onLog.value ? Math.log(x) : x)
const unscale = (v: number) => (onLog.value ? Math.exp(v) : v)

const xAxis = computed(() => {
  const xs = dots.value.map((dot) => inUnit(dot.x))
  if (!xs.length) return roundAxis(0, 1)
  const low = Math.min(...xs)
  const high = Math.max(...xs)
  if (!onLog.value) return roundAxis(low, high, isPhone.value ? 4 : 7)
  return {
    min: Math.log(low * 0.9),
    max: Math.log(high * 1.12),
    ticks: LENGTH_TICKS.filter((v) => v >= low * 0.9 && v <= high * 1.1),
  }
})
const yAxis = computed(() => {
  const ys = dots.value.map((dot) => props.consumption.convert(dot.rate))
  return ys.length ? roundAxis(Math.min(...ys), Math.max(...ys), 5) : roundAxis(0, 1)
})

const xOf = (value: number) =>
  LEFT +
  ((scale(value) - xAxis.value.min) / (xAxis.value.max - xAxis.value.min || 1)) *
    (width.value - LEFT - RIGHT)
const yOf = (value: number) =>
  TOP +
  (1 - (value - yAxis.value.min) / (yAxis.value.max - yAxis.value.min || 1)) * (base.value - TOP)

const placed = computed(() =>
  dots.value.map((dot) => ({
    dot,
    x: xOf(inUnit(dot.x)),
    y: yOf(props.consumption.convert(dot.rate)),
    lit: !props.only || props.only(dot.trip),
  })),
)
const lit = computed(() => placed.value.filter((p) => p.lit))
const radius = computed(() => (dots.value.length > 250 ? 3 : 4.5))
const pathOf = (list: readonly { x: number; y: number }[]) =>
  list.map((p) => dotPath(p.x, p.y, radius.value)).join('')

// In pixels, so what is read off lies on the line as it is drawn, whatever the scale.
const drawnCurve = computed(() =>
  curve.value.map((p) => ({ x: xOf(inUnit(p.x)), rate: yOf(props.consumption.convert(p.rate)) })),
)
const trend = computed(() => linePath(drawnCurve.value.map((p) => [p.x, p.rate])))

const grid = computed(() =>
  yAxis.value.ticks.map((v) => `M${LEFT} ${yOf(v).toFixed(1)}H${width.value - RIGHT}`).join(''),
)
const yTicks = computed(() => {
  const decimals = tickDecimals(yAxis.value.ticks)
  return yAxis.value.ticks.map((v) => ({ v, text: formatNumber(v, decimals), top: yOf(v) - 8 }))
})
const xTicks = computed(() => {
  const decimals = tickDecimals(xAxis.value.ticks)
  return xAxis.value.ticks.map((v) => ({
    v,
    text: formatNumber(v, onLog.value ? 0 : decimals),
    left: xOf(v),
  }))
})

// ── What is pointed at ────────────────────────────────────────

/** A trip, by its id, or a place along the axis in pixels. */
const hover = ref<{ trip: number | null; x: number } | null>(null)
const pinned = ref<number | null>(null)

const shownTrip = computed(() => {
  const id = hover.value ? hover.value.trip : pinned.value
  return id === null ? null : (placed.value.find((p) => p.dot.trip.entry.id === id) ?? null)
})

const typical = computed(() => {
  if (!hover.value || hover.value.trip !== null || drawnCurve.value.length === 0) return null
  const line = drawnCurve.value
  const x = Math.max(line[0]!.x, Math.min(line[line.length - 1]!.x, hover.value.x))
  return { x, y: valueAt(line, x)! }
})

function read(event: PointerEvent | MouseEvent) {
  const box = (event.currentTarget as Element).getBoundingClientRect()
  const px = ((event.clientX - box.left) / (box.width || width.value)) * width.value
  const py = ((event.clientY - box.top) / (box.height || height.value)) * height.value
  let nearest: number | null = null
  let best = REACH * REACH
  for (const p of lit.value) {
    const distance = (p.x - px) ** 2 + (p.y - py) ** 2
    if (distance < best) {
      best = distance
      nearest = p.dot.trip.entry.id
    }
  }
  return { trip: nearest, x: px }
}

function onPoint(event: PointerEvent) {
  hover.value = read(event)
}
function onPick(event: MouseEvent) {
  pinned.value = read(event).trip
}
function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    pinned.value = null
    return
  }
  const by = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
  if (by === 0 || lit.value.length === 0) return
  event.preventDefault()
  const at = lit.value.findIndex((p) => p.dot.trip.entry.id === pinned.value)
  const next = at === -1 ? 0 : Math.max(0, Math.min(lit.value.length - 1, at + by))
  hover.value = null
  pinned.value = lit.value[next]!.dot.trip.entry.id
}

// ── The line above the chart ──────────────────────────────────

const average = computed(() => addUp(props.trips, [], []).rate)

function rangeText(rate: number): string | null {
  const km = props.rangeAt(rate)
  return km === null ? null : units.value.format('distance', km, { decimals: 0 })
}

function tripText({ trip }: FactorDot): string {
  const u = units.value
  return [
    `${formatDate(trip.start, { weekday: 'short', ...DAY_MONTH })} ${formatTime(trip.start)}`,
    props.routeName(trip),
    u.format('distance', trip.km),
    u.format('speed', trip.speedKmh),
    u.format('temperature', trip.temperature, { decimals: 0 }),
  ]
    .filter(Boolean)
    .join(' · ')
}

const readout = computed(() => {
  if (shownTrip.value) {
    const { dot } = shownTrip.value
    return { big: props.consumption.format(dot.rate), text: tripText(dot) }
  }
  if (typical.value) {
    const { x, y } = typical.value
    const share = (x - LEFT) / (width.value - LEFT - RIGHT)
    const at = unscale(xAxis.value.min + share * (xAxis.value.max - xAxis.value.min))
    const shown =
      yAxis.value.min + (1 - (y - TOP) / (base.value - TOP)) * (yAxis.value.max - yAxis.value.min)
    const quantity = props.consumption.onFuel ? 'fuelConsumption' : 'energyPerDistance'
    const rate = units.value.toMetric(quantity, shown)
    const range = rangeText(rate)
    const where = `${formatNumber(at, 0)} ${units.value.symbol(QUANTITY[factor.value])}`
    return {
      big: props.consumption.format(rate),
      text: range
        ? t('statistics.factors.typicalRange', { where, range })
        : t('statistics.factors.typicalAt', { where }),
    }
  }
  const range = average.value === null ? null : rangeText(average.value)
  const how = t(touch.value ? 'statistics.factors.hintTouch' : 'statistics.factors.hint')
  return {
    big: average.value === null ? '-' : props.consumption.format(average.value),
    text: `${range ? t('statistics.factors.averageRange', { range }) : t('statistics.factors.average')} ${how}`,
  }
})
</script>

<template>
  <section class="stats-card" :aria-label="t('statistics.factors.title')">
    <div class="stats-card__head">
      <h3 class="card-title">{{ t('statistics.factors.title') }}</h3>
      <div class="factors" role="group" :aria-label="t('statistics.factors.against')">
        <button
          v-for="id in FACTORS"
          :key="id"
          type="button"
          class="factors__button"
          :aria-pressed="factor === id"
          @click="factor = id"
        >
          {{ t(`statistics.factors.${id}`) }}
        </button>
      </div>
    </div>

    <p v-if="curve.length === 0" class="factors__empty">{{ t('statistics.factors.tooFew') }}</p>
    <template v-else>
      <p class="stats-readout">
        <strong>{{ readout.big }}</strong>
        {{ readout.text }}
      </p>
      <div ref="frame" class="factors__frame" :style="{ height: `${height}px` }">
        <svg
          class="factors__plot"
          role="slider"
          tabindex="0"
          :aria-label="t('statistics.factors.label')"
          aria-valuemin="0"
          :aria-valuemax="Math.max(0, lit.length - 1)"
          :aria-valuenow="
            Math.max(
              0,
              lit.findIndex((p) => p.dot.trip.entry.id === pinned),
            )
          "
          :aria-valuetext="`${readout.big}, ${readout.text}`"
          :width="width"
          :height="height"
          :viewBox="`0 0 ${width} ${height}`"
          @pointermove="onPoint"
          @pointerdown="onPoint"
          @pointerleave="hover = null"
          @pointercancel="hover = null"
          @click="onPick"
          @keydown="onKey"
        >
          <rect :width="width" :height="height" fill="transparent" />
          <path class="factors__grid" :d="grid" />
          <path class="factors__faded" :d="pathOf(placed.filter((p) => !p.lit))" />
          <path class="factors__dots" :d="pathOf(lit)" />
          <path class="factors__trend" :d="trend" />
          <template v-if="typical">
            <path class="factors__cross" :d="`M${typical.x} ${TOP}V${base}`" />
            <path class="factors__mark" :d="dotPath(typical.x, typical.y, 5)" />
          </template>
          <path
            v-if="shownTrip"
            class="factors__ring"
            :d="dotPath(shownTrip.x, shownTrip.y, radius + 3)"
          />
        </svg>
        <div class="factors__labels" aria-hidden="true">
          <span
            v-for="tick in yTicks"
            :key="tick.v"
            class="factors__value"
            :style="{ top: `${tick.top}px` }"
            >{{ tick.text }}</span
          >
          <span
            v-for="tick in xTicks"
            :key="tick.v"
            class="factors__at"
            :style="{ left: `${tick.left}px` }"
            >{{ tick.text }}</span
          >
        </div>
      </div>
      <div class="stats-legend factors__legend">
        <span>
          {{
            t('statistics.factors.axes', {
              factor: t(`statistics.factors.axis.${factor}`),
              factorUnit: units.symbol(QUANTITY[factor]),
              unit: consumption.unit,
            })
          }}
        </span>
        <span>
          <span class="stats-key stats-key--dot factors__key-trip" aria-hidden="true" />{{
            t('statistics.factors.trip')
          }}
        </span>
        <span>
          <span class="stats-key stats-key--line factors__key-typical" aria-hidden="true" />{{
            t('statistics.factors.typical')
          }}
        </span>
      </div>
      <button
        v-if="only"
        type="button"
        class="btn btn-sm btn-outline-secondary factors__clear"
        @click="$emit('clear')"
      >
        {{ t('statistics.factors.only', { when: onlyName }) }}
      </button>
    </template>
  </section>
</template>

<style scoped>
.factors {
  display: inline-flex;
  gap: 0.25rem;
  padding: 0.2rem;
  border: 1px solid var(--color-border);
  border-radius: 8px;
}

.factors__button {
  min-height: 2rem;
  padding: 0.25rem 0.6rem;
  border: none;
  border-radius: 6px;
  background: none;
  color: var(--color-text-muted);
  font-size: 0.82rem;
  cursor: pointer;
}

.factors__button[aria-pressed='true'] {
  background: var(--color-surface-2);
  color: var(--color-text);
  font-weight: 600;
}

.factors__empty {
  margin: 1.5rem 0;
  color: var(--color-text-muted);
}

.factors__frame {
  position: relative;
  overflow: hidden;
}

.factors__plot {
  position: absolute;
  inset: 0;
  cursor: crosshair;
  touch-action: pan-y;
}

.factors__plot:focus {
  outline: none;
}

.factors__plot:focus-visible {
  outline: var(--focus-ring);
  outline-offset: -2px;
  border-radius: 6px;
}

.factors__grid {
  fill: none;
  stroke: var(--chart-grid);
}

.factors__faded {
  fill: var(--color-text-muted);
  fill-opacity: 0.2;
}

.factors__dots {
  fill: var(--stats-1);
  fill-opacity: 0.6;
}

.factors__trend {
  fill: none;
  stroke: var(--stats-2);
  stroke-width: 2.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.factors__cross {
  fill: none;
  stroke: var(--color-text-muted);
  stroke-dasharray: 3 3;
}

.factors__mark {
  fill: var(--stats-2);
  stroke: var(--color-surface);
  stroke-width: 2;
}

.factors__ring {
  fill: none;
  stroke: var(--color-text);
  stroke-width: 2;
}

.factors__labels {
  position: absolute;
  inset: 0;
  pointer-events: none;
  color: var(--chart-text);
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
  line-height: 1rem;
}

.factors__value,
.factors__at {
  position: absolute;
}

.factors__value {
  left: 0;
  width: 34px;
  text-align: right;
}

.factors__at {
  bottom: 2px;
  transform: translateX(-50%);
}

.factors__legend {
  margin-top: 0.5rem;
}

.factors__legend > :first-child {
  flex: 1 1 14rem;
}

.factors__key-trip {
  --key: var(--stats-1);
}

.factors__key-typical {
  --key: var(--stats-2);
}

.factors__clear {
  margin-top: 0.6rem;
}
</style>
