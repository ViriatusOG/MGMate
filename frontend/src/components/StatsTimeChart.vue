<script lang="ts">
/** What a chart of a period's points can draw, each with a value per point; null is a gap. */
export type TimeSeries =
  | { kind: 'bars'; values: (number | null)[]; color: string; on?: (number | null)[] }
  | { kind: 'line'; values: (number | null)[]; color: string; dashed?: boolean; dots?: boolean }
  | { kind: 'band'; low: (number | null)[]; high: (number | null)[]; color: string }
  /** A short level mark at each point, across its bar: what a bar is compared with. */
  | { kind: 'marks'; values: (number | null)[]; color: string }

export interface TimeChartPoint {
  /** The short name on the axis, and the one in full. */
  tick: string
  name: string
}

/** A level across the whole chart, such as a warning threshold. */
export interface TimeChartLevel {
  value: number
  label: string
  color: string
}
</script>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useElementWidth } from '@/composables/useElementWidth'
import { bandPath, barPath, dotPath, linePath, roundAxis, tickDecimals } from '@/utils/chartShapes'

// A chart over the period's points that answers wherever it is pointed at, not only on a dot: the
// nearest point's column is the one meant. A click or Enter picks the point, dragging a mouse over
// several picks the stretch, and the arrow keys walk along it. The point under the pointer is the
// parent's to hold, so several charts can follow one pointer.
const props = withDefaults(
  defineProps<{
    label: string
    points: readonly TimeChartPoint[]
    series: readonly TimeSeries[]
    /** Writes a value on the axis, with the decimals its steps need. */
    formatTick: (value: number, decimals: number) => string
    /** What the point says, for a screen reader. */
    describe: (index: number) => string
    height?: number
    /** Starts the axis at zero, as bars must. */
    fromZero?: boolean
    levels?: readonly TimeChartLevel[]
    /** The least the axis spans, so a steady reading does not look wild. */
    minSpan?: number
    selected?: number | null
    /** Whether a stretch can be dragged over to zoom in to it. */
    zoomable?: boolean
  }>(),
  {
    height: 210,
    fromZero: false,
    levels: () => [],
    minSpan: 0,
    selected: null,
    zoomable: false,
  },
)

const pointer = defineModel<number | null>('pointer', { required: true })

const emit = defineEmits<{
  select: [index: number]
  zoom: [from: number, to: number]
  /** Escape: back out of whatever was zoomed in to. */
  escape: []
}>()

defineSlots<{ tooltip?(props: { index: number }): unknown }>()

const TOP = 12
const RIGHT = 10
const BOTTOM = 26

const frame = ref<HTMLElement | null>(null)
const width = useElementWidth(frame)

const axis = computed(() => {
  const values = props.series.flatMap((s) => {
    if (s.kind === 'band') return [...s.low, ...s.high]
    if (s.kind === 'bars' && s.on) return s.values.map((v, i) => (v ?? 0) + (s.on![i] ?? 0))
    return s.values
  })
  const known = [
    ...values.filter((v): v is number => Number.isFinite(v)),
    ...props.levels.map((level) => level.value),
  ]
  if (!known.length) return roundAxis(0, 1)
  const low = props.fromZero ? 0 : Math.min(...known)
  const high = Math.max(...known)
  const pad = props.fromZero ? 0 : Math.max(0, props.minSpan - (high - low)) / 2
  return roundAxis(low - pad, high + pad, props.height > 250 ? 5 : 4)
})
const tickTexts = computed(() => {
  const decimals = tickDecimals(axis.value.ticks)
  return axis.value.ticks.map((value) => ({ value, text: props.formatTick(value, decimals) }))
})
const left = computed(() => Math.max(...tickTexts.value.map((tick) => tick.text.length)) * 7.5 + 10)

const innerWidth = computed(() => Math.max(10, width.value - left.value - RIGHT))
const step = computed(() => innerWidth.value / Math.max(1, props.points.length))
const base = computed(() => props.height - BOTTOM)

const x = (index: number) => left.value + step.value * (index + 0.5)
const y = (value: number) =>
  TOP + (base.value - TOP) * (1 - (value - axis.value.min) / (axis.value.max - axis.value.min || 1))
const plot = (values: readonly (number | null)[]) =>
  values.map((v, i) => [x(i), v === null ? null : y(v)] as const)

const barWidth = computed(() => Math.max(2, Math.min(34, step.value * 0.68)))

interface Shape {
  d: string
  fill?: string
  opacity?: number
  stroke?: string
  strokeWidth?: number
  dash?: string
}

const shapes = computed<Shape[]>(() =>
  props.series.flatMap((s): Shape[] => {
    if (s.kind === 'band')
      return [{ d: bandPath(plot(s.low), plot(s.high)), fill: s.color, opacity: 0.18 }]
    if (s.kind === 'bars') {
      const bw = barWidth.value
      const d = s.values
        .map((v, i) => {
          const under = s.on?.[i] ?? 0
          if (!v) return ''
          // A hair of the card between two stacked parts, so they read as two.
          const foot = y(under) - (under > 0 ? 2 : 0)
          return barPath(x(i) - bw / 2, bw, y(under + v), foot)
        })
        .join('')
      return [{ d, fill: s.color }]
    }
    if (s.kind === 'marks') {
      const w = barWidth.value + 4
      const d = s.values
        .map((v, i) =>
          v ? `M${(x(i) - w / 2).toFixed(1)} ${y(v).toFixed(1)}h${w.toFixed(1)}` : '',
        )
        .join('')
      return [{ d, stroke: s.color, strokeWidth: 2 }]
    }
    const line = {
      d: linePath(plot(s.values)),
      stroke: s.color,
      strokeWidth: 2,
      dash: s.dashed ? '4 4' : undefined,
    }
    if (!s.dots) return [line]
    const r = props.points.length > 40 ? 2 : 3
    const dots = plot(s.values)
      .map(([px, py]) => (py === null ? '' : dotPath(px, py, r)))
      .join('')
    return [line, { d: dots, fill: s.color }]
  }),
)

const grid = computed(() =>
  axis.value.ticks.map((v) => `M${left.value} ${y(v).toFixed(1)}H${width.value - RIGHT}`).join(''),
)

// Counted back from the newest point, which is the one people look for.
const dateTicks = computed(() => {
  const last = props.points.length - 1
  const every = Math.max(
    1,
    Math.ceil(props.points.length / Math.max(2, Math.floor(innerWidth.value / 78))),
  )
  const ticks: { index: number; text: string; x: number }[] = []
  for (let i = last; i >= 0; i -= every) {
    const at = x(i)
    if (at > 24 && at < width.value - 18)
      ticks.push({ index: i, text: props.points[i]!.tick, x: at })
  }
  return ticks
})

const active = computed(() =>
  pointer.value !== null && pointer.value < props.points.length ? pointer.value : null,
)
const activeDots = computed(() => {
  const i = active.value
  if (i === null) return ''
  return props.series
    .flatMap((s) => (s.kind === 'line' ? [s.values[i] ?? null] : []))
    .map((v) => (v === null ? '' : dotPath(x(i), y(v), 3.5)))
    .join('')
})

const column = (from: number, to: number) =>
  `M${x(from) - step.value / 2} ${TOP}H${x(to) + step.value / 2}V${base.value}H${x(from) - step.value / 2}Z`

// ── Pointing, dragging and keys ───────────────────────────────

const drag = ref<{ from: number; to: number } | null>(null)

function indexAt(event: PointerEvent): number {
  const box = (event.currentTarget as Element).getBoundingClientRect()
  const px = ((event.clientX - box.left) / (box.width || width.value)) * width.value
  return Math.max(0, Math.min(props.points.length - 1, Math.floor((px - left.value) / step.value)))
}

function onMove(event: PointerEvent) {
  const index = indexAt(event)
  if (pointer.value !== index) pointer.value = index
  if (drag.value) drag.value.to = index
}

function onDown(event: PointerEvent) {
  if (event.button !== 0) return
  const index = indexAt(event)
  pointer.value = index
  // A finger dragged over the chart scrolls the page, so only a mouse or a pen marks a stretch.
  if (!props.zoomable || event.pointerType === 'touch') return
  ;(event.currentTarget as Element).setPointerCapture?.(event.pointerId)
  drag.value = { from: index, to: index }
}

function onUp(event: PointerEvent) {
  if (event.button !== 0) return
  const index = indexAt(event)
  const from = drag.value?.from ?? index
  drag.value = null
  if (from !== index) emit('zoom', Math.min(from, index), Math.max(from, index))
  else emit('select', index)
}

function onLeave() {
  if (!drag.value) pointer.value = null
}

function onCancel() {
  drag.value = null
  pointer.value = null
}

function onBlur() {
  pointer.value = null
}

const lastIndex = computed(() => props.points.length - 1)
const current = computed(() => active.value ?? props.selected ?? lastIndex.value)

function onKey(event: KeyboardEvent) {
  const moves: Record<string, number> = {
    ArrowLeft: current.value - 1,
    ArrowRight: current.value + 1,
    Home: 0,
    End: lastIndex.value,
  }
  const target = moves[event.key]
  if (target !== undefined) {
    event.preventDefault()
    pointer.value = Math.max(0, Math.min(lastIndex.value, target))
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    emit('select', current.value)
  } else if (event.key === 'Escape') {
    pointer.value = null
    emit('escape')
  }
}

const tooltipSide = computed(() => {
  if (active.value === null) return {}
  const at = x(active.value)
  return at > width.value * 0.56
    ? { right: `${width.value - at + 12}px` }
    : { left: `${at + 12}px` }
})
</script>

<template>
  <div ref="frame" class="time-chart" :style="{ height: `${height}px` }">
    <svg
      v-if="points.length > 0"
      class="time-chart__plot"
      role="slider"
      tabindex="0"
      :aria-label="label"
      aria-valuemin="0"
      :aria-valuemax="lastIndex"
      :aria-valuenow="current"
      :aria-valuetext="describe(current)"
      :width="width"
      :height="height"
      :viewBox="`0 0 ${width} ${height}`"
      @pointermove="onMove"
      @pointerdown="onDown"
      @pointerup="onUp"
      @pointerleave="onLeave"
      @pointercancel="onCancel"
      @keydown="onKey"
      @blur="onBlur"
    >
      <rect :width="width" :height="height" fill="transparent" />
      <path
        v-if="selected !== null && selected >= 0"
        class="time-chart__selected"
        :d="column(selected, selected)"
      />
      <path class="time-chart__grid" :d="grid" />
      <path
        v-for="(shape, i) in shapes"
        :key="i"
        :d="shape.d"
        :fill="shape.fill ?? 'none'"
        :fill-opacity="shape.opacity"
        :stroke="shape.stroke"
        :stroke-width="shape.strokeWidth"
        :stroke-dasharray="shape.dash"
        stroke-linejoin="round"
        stroke-linecap="round"
      />
      <path
        v-for="level in levels"
        :key="level.label"
        :d="`M${left} ${y(level.value)}H${width - RIGHT}`"
        :stroke="level.color"
        stroke-width="1.5"
        stroke-dasharray="5 4"
      />
      <template v-if="active !== null">
        <path class="time-chart__cross" :d="`M${x(active)} ${TOP}V${base}`" />
        <path class="time-chart__dots" :d="activeDots" />
      </template>
      <path
        v-if="drag && drag.from !== drag.to"
        class="time-chart__drag"
        :d="column(Math.min(drag.from, drag.to), Math.max(drag.from, drag.to))"
      />
    </svg>

    <div class="time-chart__labels" aria-hidden="true">
      <span
        v-for="tick in tickTexts"
        :key="tick.value"
        class="time-chart__value"
        :style="{ top: `${y(tick.value) - 8}px`, width: `${left - 8}px` }"
        >{{ tick.text }}</span
      >
      <span
        v-for="tick in dateTicks"
        :key="tick.index"
        class="time-chart__date"
        :style="{ left: `${tick.x}px` }"
        >{{ tick.text }}</span
      >
      <span
        v-for="level in levels"
        :key="level.label"
        class="time-chart__level"
        :style="{ top: `${y(level.value) - 17}px` }"
        >{{ level.label }}</span
      >
    </div>

    <div
      v-if="active !== null && !drag && $slots.tooltip"
      class="time-chart__tooltip"
      aria-hidden="true"
      :style="tooltipSide"
    >
      <slot name="tooltip" :index="active" />
    </div>
  </div>
</template>

<style scoped>
.time-chart {
  position: relative;
  min-width: 0;
  overflow: hidden;
}

.time-chart__plot {
  position: absolute;
  inset: 0;
  cursor: crosshair;
  touch-action: pan-y;
  user-select: none;
}

.time-chart__plot:focus {
  outline: none;
}

.time-chart__plot:focus-visible {
  outline: var(--focus-ring);
  outline-offset: -2px;
  border-radius: 6px;
}

.time-chart__grid {
  fill: none;
  stroke: var(--chart-grid);
}

.time-chart__selected {
  fill: var(--color-text);
  fill-opacity: 0.07;
}

.time-chart__cross {
  fill: none;
  stroke: var(--color-text-muted);
  stroke-dasharray: 3 3;
}

.time-chart__dots {
  fill: var(--color-text);
  stroke: var(--color-surface);
  stroke-width: 1.5;
}

.time-chart__drag {
  fill: var(--color-primary);
  fill-opacity: 0.22;
}

.time-chart__labels {
  position: absolute;
  inset: 0;
  pointer-events: none;
  color: var(--chart-text);
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
  line-height: 1rem;
  white-space: nowrap;
}

.time-chart__value,
.time-chart__date,
.time-chart__level {
  position: absolute;
}

.time-chart__value {
  left: 0;
  text-align: right;
}

.time-chart__date {
  bottom: 2px;
  transform: translateX(-50%);
}

.time-chart__level {
  right: 12px;
  padding-inline: 0.2rem;
  border-radius: 3px;
  background: color-mix(in srgb, var(--color-surface) 75%, transparent);
}

.time-chart__tooltip {
  position: absolute;
  top: 6px;
  z-index: 1;
  min-width: 9rem;
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-bg);
  box-shadow: 0 8px 24px var(--shadow-pop);
  font-size: 0.8rem;
  line-height: 1.5;
  pointer-events: none;
  white-space: nowrap;
}
</style>
