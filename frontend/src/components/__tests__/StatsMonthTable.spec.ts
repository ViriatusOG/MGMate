import { describe, it, expect, beforeEach } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia, setActivePinia } from 'pinia'
import en from '@/locales/en.json'
import { useStatsMetrics } from '@/composables/useStatsMetrics'
import type { VehicleType } from '@/services/vehicleApi'
import { addUp, monthsOf, type StatsFigures } from '@/utils/statsExplorer'
import StatsMonthTable from '../StatsMonthTable.vue'

const i18n = createI18n({ legacy: false, locale: 'en', messages: { en } })

const figures = (values: Partial<StatsFigures>): StatsFigures => ({
  ...addUp([], [], []),
  ...values,
})
const august = figures({ trips: 12, km: 1234.4, used: 42.5, rate: 160, homeCost: 9.5 })
const september = figures({ trips: 3, km: 80.6 })
const total = figures({ trips: 15, km: 1315, used: 42.5, rate: 160, homeCost: 9.5 })
const [first, second] = monthsOf({ first: new Date(2026, 7, 1), last: new Date(2026, 8, 30) })

function mountTable(vehicleType: VehicleType) {
  return mount(
    defineComponent({
      setup() {
        const { metrics } = useStatsMetrics({
          vehicleType: ref(vehicleType),
          capacityKwh: ref(64),
          currency: ref('GBP'),
        })
        const months = [
          { point: first!, figures: august },
          { point: second!, figures: september },
        ]
        return () => h(StatsMonthTable, { months, total, metrics: metrics.value })
      },
    }),
    { global: { plugins: [i18n] } },
  )
}

function cells(wrapper: ReturnType<typeof mountTable>, selector: string) {
  return wrapper.findAll(`${selector} > *`).map((cell) => cell.text())
}

describe('StatsMonthTable', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  it('lists every month with its figures, and the total', () => {
    const wrapper = mountTable('bev')

    expect(cells(wrapper, 'thead tr').slice(0, 3)).toEqual(['Month', 'Trips', 'Distance (km)'])
    expect(cells(wrapper, 'tbody tr:first-child').slice(0, 3)).toEqual(['Aug 2026', '12', '1,234'])
    expect(cells(wrapper, 'tfoot tr').slice(0, 3)).toEqual(['Total', '15', '1,315'])
    expect(cells(wrapper, 'tfoot tr').slice(-1)).toEqual(['£9.50'])
  })

  it("shows a hybrid's fuel, and a month without readings as a dash", () => {
    const wrapper = mountTable('hev')

    expect(cells(wrapper, 'thead tr').slice(-1)).toEqual(['Fuel used (L)'])
    expect(cells(wrapper, 'tbody tr:first-child').slice(-1)).toEqual(['42.5'])
    expect(cells(wrapper, 'tbody tr:last-child').slice(-1)).toEqual(['-'])
  })

  it('opens a month by its name', async () => {
    const wrapper = mountTable('bev')

    await wrapper.findAll('.stats-link')[1]!.trigger('click')

    expect(wrapper.findComponent(StatsMonthTable).emitted('open')).toEqual([[second]])
  })
})
