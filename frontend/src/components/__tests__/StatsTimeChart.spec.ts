import { describe, it, expect } from 'vitest'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import StatsTimeChart, { type TimeSeries } from '../StatsTimeChart.vue'

const points = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((name) => ({ tick: name, name }))

const BARS: TimeSeries[] = [{ kind: 'bars', values: [10, 20, null, 30, 15], color: 'red' }]

function mountChart(props: Record<string, unknown> = {}) {
  const wrapper = mount(StatsTimeChart, {
    props: {
      label: 'Distance',
      points,
      series: BARS,
      fromZero: true,
      zoomable: true,
      formatTick: (value: number) => String(value),
      describe: (index: number) => `${points[index]!.name}: ${index}`,
      pointer: null,
      'onUpdate:pointer': (pointer: number | null) => wrapper.setProps({ pointer }),
      ...props,
    },
    slots: { tooltip: '<b class="tip">{{ params.index }}</b>' },
  })
  return wrapper
}

// Without a layout the chart is 600 px wide; its points share what its axis leaves of that.
const xOf = (index: number) => 32.5 + ((600 - 32.5) / 5) * (index + 0.5)

async function point(
  wrapper: ReturnType<typeof mountChart>,
  type: string,
  index: number,
  more: PointerEventInit = {},
) {
  wrapper
    .find('svg')
    .element.dispatchEvent(
      new PointerEvent(type, { clientX: xOf(index), clientY: 50, pointerType: 'mouse', ...more }),
    )
  await nextTick()
}

describe('StatsTimeChart', () => {
  it('reads the point whose column is pointed at, wherever in it', async () => {
    const wrapper = mountChart()

    await point(wrapper, 'pointermove', 2, { clientY: 5 })

    expect(wrapper.emitted('update:pointer')).toEqual([[2]])
    expect(wrapper.find('.time-chart__tooltip').exists()).toBe(true)
    await wrapper.find('svg').trigger('pointerleave')
    expect(wrapper.find('.time-chart__tooltip').exists()).toBe(false)
  })

  it('picks a point on a click', async () => {
    const wrapper = mountChart()

    await point(wrapper, 'pointerdown', 3)
    await point(wrapper, 'pointerup', 3)

    expect(wrapper.emitted('select')).toEqual([[3]])
    expect(wrapper.emitted('zoom')).toBeUndefined()
  })

  it('zooms in to what is dragged over, in either direction', async () => {
    const wrapper = mountChart()

    await point(wrapper, 'pointerdown', 3)
    await point(wrapper, 'pointermove', 1)
    expect(wrapper.find('.time-chart__drag').exists()).toBe(true)
    await point(wrapper, 'pointerup', 1)

    expect(wrapper.emitted('zoom')).toEqual([[1, 3]])
    expect(wrapper.emitted('select')).toBeUndefined()
  })

  // Dragging a finger is how a phone scrolls the page past the chart.
  it('does not zoom for a finger', async () => {
    const wrapper = mountChart()

    await point(wrapper, 'pointerdown', 1, { pointerType: 'touch' })
    await point(wrapper, 'pointermove', 3, { pointerType: 'touch' })
    await point(wrapper, 'pointerup', 3, { pointerType: 'touch' })

    expect(wrapper.emitted('zoom')).toBeUndefined()
    expect(wrapper.emitted('select')).toEqual([[3]])
  })

  it('can be read and used with the keyboard', async () => {
    const wrapper = mountChart({ selected: 3 })
    const plot = wrapper.find('svg')
    expect(plot.attributes('aria-valuetext')).toBe('Thu: 3')

    await plot.trigger('keydown', { key: 'ArrowLeft' })
    expect(plot.attributes('aria-valuetext')).toBe('Wed: 2')
    await plot.trigger('keydown', { key: 'Home' })
    await plot.trigger('keydown', { key: 'ArrowLeft' })
    await plot.trigger('keydown', { key: 'Enter' })
    await plot.trigger('keydown', { key: 'Escape' })

    expect(wrapper.emitted('select')).toEqual([[0]])
    expect(wrapper.emitted('escape')).toHaveLength(1)
  })

  it('draws no broken path when there is nothing to draw', () => {
    const wrapper = mountChart({
      series: [{ kind: 'line', values: points.map(() => null), color: 'red', dots: true }],
    })

    expect(wrapper.html()).not.toMatch(/NaN|Infinity/)
  })
})
