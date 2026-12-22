import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { defineComponent, h } from 'vue'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { useDashboardSettingsStore } from '@/stores/settingsDashboard'
import { createI18n } from 'vue-i18n'
import en from '@/locales/en.json'
import StatisticsView from '../StatisticsView.vue'
import {
  vehicleApi,
  type DailyStat,
  type TelemetrySnapshot,
  type TripSummary,
  type Vehicle,
  type VehicleAggregateStats,
} from '@/services/vehicleApi'
import { ApiError } from '@/services/apiCore'
import { tripLogApi, type TripLogEntry } from '@/services/tripLogApi'
import { chargesApi, type ChargeSession } from '@/services/chargesApi'
import { charge, dailyStat, logEntry } from '@/utils/__tests__/statsFixtures'
import { useVehicleStore } from '@/stores/vehicle'
import { useUiSettingsStore } from '@/stores/settingsUi'

vi.mock('@/services/vehicleApi', () => ({
  vehicleApi: {
    list: vi.fn<() => Promise<Vehicle[]>>(),
    status: vi.fn<() => Promise<TelemetrySnapshot | null>>(),
    config: vi.fn<() => Promise<Record<string, string>>>(),
    dailyStats: vi.fn<() => Promise<DailyStat[]>>(),
    tripSummaries: vi.fn<() => Promise<TripSummary[]>>(),
    stats: vi.fn<() => Promise<VehicleAggregateStats>>(),
  },
}))

vi.mock('@/services/tripLogApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/tripLogApi')>()),
  tripLogApi: { log: vi.fn<() => Promise<TripLogEntry[]>>() },
}))
vi.mock('@/services/chargesApi', () => ({
  chargesApi: { log: vi.fn<() => Promise<ChargeSession[]>>() },
}))
vi.mock('@/services/commutePlacesApi', () => ({
  commutePlacesApi: { list: () => Promise.resolve([]) },
}))

// The parking map is Leaflet's business; a marker per spot is all these tests look at.
vi.mock('@vue-leaflet/vue-leaflet', () => ({
  LMap: defineComponent({
    setup:
      (_, { slots }) =>
      () =>
        h('div', slots.default?.()),
  }),
  LMarker: defineComponent({ setup: () => () => h('div', { class: 'marker' }) }),
}))
vi.mock('@/composables/useBasemap', () => ({ useBasemap: () => undefined }))

// Loaded only in edit mode, as an async component; see DashboardView.spec.ts.
vi.mock('@/components/EditableCardGrid.vue', () => ({
  __esModule: true,
  default: { template: '<div class="card-grid" />' },
}))

// A car that has not reported yet: the API answers 204, which the client returns as undefined.
const noStatus = undefined as unknown as TelemetrySnapshot

const i18n = createI18n({ legacy: false, locale: 'en', messages: { en } })
const insights = en.statistics.insights

enableAutoUnmount(afterEach)

function car(vehicleType: Vehicle['vehicleType']): Vehicle {
  return { id: 1, vin: 'FAKEVN00000000001', vehicleType } as Vehicle
}

function trip(overrides: Partial<TripSummary>): TripSummary {
  return {
    index: 0,
    id: 1,
    startedAt: '2026-10-10T07:00:00Z',
    endedAt: '2026-10-10T07:30:00Z',
    distanceKm: 10,
    pointCount: 50,
    startLatitude: 52.09,
    startLongitude: 5.12,
    endLatitude: 52.09,
    endLongitude: 5.12,
    maxSpeedKmh: null,
    avgMovingSpeedKmh: null,
    movingSpeedSamples: 0,
    ...overrides,
  }
}

// Three trips from home, two of them ending back home.
const trips = [
  trip({ index: 0, id: 1, distanceKm: 12 }),
  trip({ index: 1, id: 2, distanceKm: 30, endLatitude: 52.37, endLongitude: 4.9 }),
  trip({ index: 2, id: 3, distanceKm: 18 }),
]

// The same three as the log has them, on 9, 14 and 17 October.
const log = [
  logEntry(new Date(2026, 9, 9, 8), { distanceKm: 12, energyCounterUsed: 1.8 }),
  logEntry(new Date(2026, 9, 14, 8), { distanceKm: 30, energyCounterUsed: 4.5 }),
  logEntry(new Date(2026, 9, 17, 11), { distanceKm: 18, energyCounterUsed: 2.7 }),
]

/** Answers a log request with what started between its dates, as the API does. */
function answer<T extends { startedAt: string }>(items: T[]) {
  return async (_vin: string, from: string, to: string) =>
    items.filter((i) => i.startedAt >= from && i.startedAt < to)
}

/** A reading for every day asked for, as the API sends them. */
async function everyDay(_vin: string, from: string, to: string): Promise<DailyStat[]> {
  const days: DailyStat[] = []
  for (let d = new Date(`${from}T12:00:00Z`); ; d = new Date(d.getTime() + 86_400_000)) {
    const date = d.toISOString().slice(0, 10)
    if (date > to) return days
    days.push(
      dailyStat(date, {
        batteryVoltage: 12.6,
        exteriorTemperature: 10,
        tyrePressureFrontLeft: 2.5,
        tyrePressureFrontRight: 2.5,
        tyrePressureRearLeft: 2.5,
        tyrePressureRearRight: 2.5,
      }),
    )
  }
}

const parked = { recordedAt: '2026-10-19T10:00:00Z', batteryVoltage: 12.6 } as TelemetrySnapshot

async function mountView() {
  const wrapper = mount(StatisticsView, {
    global: {
      plugins: [i18n, pinia],
      stubs: {
        FontAwesomeIcon: true,
        StatsPeriodFilter: true,
        CardInfoWrap: { template: '<div><slot /></div>' },
      },
    },
  })
  await flushPromises()
  return wrapper
}

// Each insight card shown, by its label, with its value and unit as the card's tooltip has them.
function shownInsights(wrapper: Awaited<ReturnType<typeof mountView>>) {
  return Object.fromEntries(
    wrapper
      .findAll('.status-card')
      .map((card) => [
        card.find('.status-card__label').text(),
        card.find('.status-card__value').attributes('title'),
      ]),
  )
}

// Handed to the mount and to every store the test reads, rather than left to the active pinia,
// which a busy test run has been seen to switch between a mount and its assertions.
let pinia: Pinia

describe('StatisticsView', () => {
  beforeEach(() => {
    localStorage.clear()
    pinia = createPinia()
    setActivePinia(pinia)
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-19T12:00:00Z'))
    vi.mocked(vehicleApi.list).mockResolvedValue([car('hev')])
    vi.mocked(vehicleApi.status).mockResolvedValue(parked)
    vi.mocked(vehicleApi.config).mockResolvedValue({})
    vi.mocked(vehicleApi.dailyStats).mockResolvedValue([])
    vi.mocked(vehicleApi.tripSummaries).mockResolvedValue(trips)
    vi.mocked(tripLogApi.log).mockImplementation(answer(log))
    vi.mocked(chargesApi.log).mockResolvedValue([])
    vi.mocked(vehicleApi.stats).mockResolvedValue({
      climateUsagePct: 25,
      climateOnSnapshots: 1,
      totalClimateSnapshots: 4,
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  // The last 30 days are the 30 before today, and today.
  it('loads the last 30 days for the car', async () => {
    await mountView()

    const [vin, from, to] = vi.mocked(vehicleApi.dailyStats).mock.calls[0]!
    expect(vin).toBe('FAKEVN00000000001')
    expect(from).toBe('2026-09-19')
    expect(to).toBe('2026-10-19')
    const [, fromIso, toIso] = vi.mocked(vehicleApi.tripSummaries).mock.calls[0]!
    expect(vehicleApi.stats).toHaveBeenCalledWith('FAKEVN00000000001', fromIso, toIso)
    expect(vehicleApi.status).toHaveBeenCalledWith('FAKEVN00000000001')
    expect(vehicleApi.config).toHaveBeenCalledWith('FAKEVN00000000001')
  })

  it("sums the period's trips into its insights", async () => {
    // Some are off by default, so switched on here to check them.
    for (const item of useDashboardSettingsStore(pinia).statsInsights) item.visible = true
    const wrapper = await mountView()

    const shown = shownInsights(wrapper)
    expect(shown[insights.tripCount]).toBe('3')
    expect(shown[insights.avgTripLength]).toBe('20.0 km')
    expect(shown[insights.climateUsage]).toBe('25%')
    expect(shown[insights.parkingLocations]).toBe('2')
    expect(shown[insights.batteryVoltageTrend]).toBe('12.6 V')
  })

  it('leaves out the electric share for a car without a plug', async () => {
    const wrapper = await mountView()

    expect(shownInsights(wrapper)).not.toHaveProperty(insights.electricShare)
  })

  it("shows a plug-in hybrid's electric share of today's driving", async () => {
    vi.mocked(vehicleApi.list).mockResolvedValue([car('phev')])
    vi.mocked(vehicleApi.status).mockResolvedValue({
      ...parked,
      mileageOfTheDay: 40,
      mileageSinceLastCharge: 30,
    } as TelemetrySnapshot)

    const wrapper = await mountView()

    expect(shownInsights(wrapper)[insights.electricShare]).toBe('75%')
  })

  it('shows where the car parked once the insight is opened', async () => {
    const wrapper = await mountView()

    await wrapper.find('.status-card--clickable').trigger('click')

    // The modal is teleported to the page's body.
    expect(document.body.querySelectorAll('.marker')).toHaveLength(2)
    expect(document.body.textContent).toContain(en.statistics.parking.hint)
  })

  it('counts where the first trip set off from as a parking location', async () => {
    vi.mocked(vehicleApi.tripSummaries).mockResolvedValue([
      trip({ startLatitude: 51.45, startLongitude: -0.97 }),
    ])

    const wrapper = await mountView()

    expect(shownInsights(wrapper)[insights.parkingLocations]).toBe('2')
  })

  it('without trips, shows the one place the car has stood all period', async () => {
    vi.mocked(vehicleApi.tripSummaries).mockResolvedValue([])
    vi.mocked(vehicleApi.status).mockResolvedValue({
      ...parked,
      latitude: 51.45,
      longitude: -0.97,
    } as TelemetrySnapshot)

    const wrapper = await mountView()
    expect(shownInsights(wrapper)[insights.parkingLocations]).toBe('1')
    await wrapper.find('.status-card--clickable').trigger('click')

    expect(document.body.querySelectorAll('.marker')).toHaveLength(1)
    expect(document.body.textContent).toContain(en.statistics.parking.standing)
  })

  it('says so, rather than opening an empty map, when there is no parking location', async () => {
    vi.mocked(vehicleApi.tripSummaries).mockResolvedValue([])
    // Readings from the car, but no trips and no position.
    vi.mocked(vehicleApi.dailyStats).mockResolvedValue([
      { date: '2026-10-19', batteryVoltage: 12.6 },
    ] as Awaited<ReturnType<typeof vehicleApi.dailyStats>>)

    const wrapper = await mountView()
    expect(shownInsights(wrapper)[insights.parkingLocations]).toBe('0')
    await wrapper.find('.status-card--clickable').trigger('click')

    expect(document.body.querySelectorAll('.marker')).toHaveLength(0)
    expect(document.body.querySelector('.parking-modal-map')).toBeNull()
    expect(document.body.textContent).toContain(en.statistics.parking.none)
  })

  it('loads the new days when the period changes, with a month table for a long one', async () => {
    const wrapper = await mountView()
    expect(wrapper.find('.stats-months').exists()).toBe(false)
    vi.mocked(vehicleApi.dailyStats).mockClear()
    vi.mocked(vehicleApi.dailyStats).mockImplementation(everyDay)

    useUiSettingsStore(pinia).statsPeriod = { preset: 'last90', from: null, to: null }
    await flushPromises()

    const [, from, to] = vi.mocked(vehicleApi.dailyStats).mock.calls[0]!
    expect(from).toBe('2026-07-21')
    expect(to).toBe('2026-10-19')
    expect(wrapper.find('.stats-months').exists()).toBe(true)
  })

  it('loads again once a trip ends', async () => {
    await mountView()
    vi.mocked(vehicleApi.tripSummaries).mockClear()

    useVehicleStore(pinia).notifyTripCompleted()
    await flushPromises()

    expect(vehicleApi.tripSummaries).toHaveBeenCalledOnce()
  })

  it('says there is no data yet for a car that has reported nothing', async () => {
    vi.mocked(vehicleApi.status).mockResolvedValue(noStatus)
    vi.mocked(vehicleApi.tripSummaries).mockResolvedValue([])
    vi.mocked(tripLogApi.log).mockResolvedValue([])

    const wrapper = await mountView()

    expect(wrapper.find('.empty-state').text()).toBe(en.dashboard.noData)
    expect(wrapper.find('.status-card').exists()).toBe(false)
  })

  it('says something went wrong when the days cannot be loaded', async () => {
    vi.mocked(vehicleApi.status).mockResolvedValue(noStatus)
    vi.mocked(vehicleApi.tripSummaries).mockResolvedValue([])
    vi.mocked(tripLogApi.log).mockResolvedValue([])
    vi.mocked(vehicleApi.dailyStats).mockRejectedValue(new ApiError(500, '/daily-stats'))

    const wrapper = await mountView()

    expect(wrapper.find('.empty-state[role="alert"]').exists()).toBe(true)
  })

  it('says so when the trips cannot be loaded, rather than showing too little', async () => {
    vi.mocked(tripLogApi.log).mockRejectedValue(new ApiError(500, '/trips/log'))

    const wrapper = await mountView()

    expect(wrapper.find('.stats-error[role="alert"]').exists()).toBe(true)
  })

  describe('for an electric car', () => {
    const tile = (wrapper: Awaited<ReturnType<typeof mountView>>, name: string) =>
      wrapper.findAll('.stats-tiles__tile').find((b) => b.text().startsWith(name))!
    const plot = (wrapper: Awaited<ReturnType<typeof mountView>>) =>
      wrapper.find('.explorer .time-chart__plot')

    beforeEach(() => {
      vi.mocked(vehicleApi.list).mockResolvedValue([car('bev')])
      vi.mocked(vehicleApi.dailyStats).mockImplementation(everyDay)
      vi.mocked(chargesApi.log).mockImplementation(
        answer([charge(new Date(2026, 9, 14, 20)), charge(new Date(2026, 8, 2, 20))]),
      )
    })

    it('sets each figure against the days before', async () => {
      // 40 km on 1 September, within the 31 days before the period.
      vi.mocked(tripLogApi.log).mockImplementation(
        answer([logEntry(new Date(2026, 8, 1, 8), { distanceKm: 40 }), ...log]),
      )
      const wrapper = await mountView()

      expect(tile(wrapper, 'Distance').text()).toContain('60km')
      expect(tile(wrapper, 'Distance').text()).toContain('▲ 50% vs 40')

      await wrapper.find('.stats-toolbar input').setValue(false)
      expect(tile(wrapper, 'Distance').text()).toContain('3 trips')
    })

    it('says there is nothing to compare with before the car was recorded', async () => {
      vi.mocked(vehicleApi.dailyStats).mockImplementation(async (vin, from, to) =>
        from < '2026-09-19' ? [] : everyDay(vin, from!, to!),
      )
      const wrapper = await mountView()

      expect(tile(wrapper, 'Distance').text()).toContain(en.statistics.compare.none)
    })

    it('charts the figure whose tile is picked', async () => {
      const wrapper = await mountView()
      expect(wrapper.find('.explorer .card-title').text()).toBe('Distance per day')

      await tile(wrapper, 'Charging cost').trigger('click')

      expect(wrapper.find('.explorer .card-title').text()).toBe('Charging cost per day')
    })

    it('opens on the last day driven, and lists the trips and charges of the day picked', async () => {
      const wrapper = await mountView()
      expect(wrapper.find('.day-panel__title').text()).toMatch(/^Sat,? 17 Oct$/)

      for (let i = 0; i < 3; i++) await plot(wrapper).trigger('keydown', { key: 'ArrowLeft' })
      await plot(wrapper).trigger('keydown', { key: 'Enter' })

      expect(wrapper.find('.day-panel__title').text()).toMatch(/^Wed,? 14 Oct$/)
      expect(wrapper.findAll('.day-panel__list li')).toHaveLength(2)
      expect(wrapper.find('.day-panel__list').text()).toContain(en.statistics.day.chargedHome)
    })

    it('reads every chart at the day pointed at in one of them', async () => {
      const wrapper = await mountView()

      await plot(wrapper).trigger('keydown', { key: 'Home' })

      expect(wrapper.find('.health__when').text()).toMatch(/^Sat,? 19 Sept?$/)
      expect(wrapper.findAll('.health .time-chart__cross')).toHaveLength(3)
    })

    it('zooms the whole page in to a month, and back out again', async () => {
      useUiSettingsStore(pinia).statsPeriod = { preset: 'last90', from: null, to: null }
      const wrapper = await mountView()
      expect(shownInsights(wrapper)[insights.tripCount]).toBe('3')

      await wrapper.findAll('.stats-months .stats-link')[2]!.trigger('click')

      expect(wrapper.find('.view-header__caption').text()).toMatch(/^1 Sept? - 30 Sept? 2026$/)
      expect(shownInsights(wrapper)[insights.tripCount]).toBe('0')
      await wrapper.find('.stats-toolbar__all').trigger('click')
      expect(shownInsights(wrapper)[insights.tripCount]).toBe('3')
    })

    it("leads from a finding to its chart, and from the week's pattern to its trips", async () => {
      // Ten commutes, each a degree milder and a little cheaper than the one before.
      vi.mocked(tripLogApi.log).mockImplementation(
        answer(
          Array.from({ length: 10 }, (_, i) =>
            logEntry(new Date(2026, 9, 1 + i, 8), {
              outsideTemperature: i,
              energyCounterUsed: 4 - i * 0.1,
            }),
          ),
        ),
      )
      vi.mocked(vehicleApi.config).mockResolvedValue({})
      const wrapper = await mountView()
      const factors = wrapper.findAll('.factors__button')
      await factors[2]!.trigger('click')

      const cold = wrapper
        .findAll('.findings__card')
        .find((c) => c.text().includes('Cold weather'))!
      await cold.find('button').trigger('click')
      expect(factors.map((b) => b.attributes('aria-pressed'))).toEqual(['true', 'false', 'false'])

      // Thursday 1 and 8 October.
      await wrapper.find('.pattern__cell[aria-label^="Thursday"]:not([disabled])').trigger('click')
      expect(wrapper.find('.factors__clear').text()).toBe('Only Thu 08:00 trips. Show all')
      expect(wrapper.find('.factors__dots').attributes('d')!.match(/M/g)).toHaveLength(2)
      await wrapper.find('.factors__clear').trigger('click')
      expect(wrapper.find('.factors__dots').attributes('d')!.match(/M/g)).toHaveLength(10)
    })

    it('shows one tyre on its own, and all four again when the last is switched off', async () => {
      const wrapper = await mountView()
      const pressed = () =>
        wrapper.findAll('.health__tyre').map((b) => b.attributes('aria-pressed') === 'true')

      for (const i of [0, 1, 2]) await wrapper.findAll('.health__tyre')[i]!.trigger('click')
      expect(pressed()).toEqual([false, false, false, true])
      await wrapper.findAll('.health__tyre')[3]!.trigger('click')

      expect(pressed()).toEqual([true, true, true, true])
    })

    it('leaves out a chart the layout has switched off', async () => {
      useDashboardSettingsStore(pinia).statsCharts.find((c) => c.id === 'tyreChart')!.visible =
        false

      const wrapper = await mountView()

      expect(wrapper.find('[data-chart="tyreChart"]').exists()).toBe(false)
      expect(wrapper.find('[data-chart="voltage12vChart"]').exists()).toBe(true)
    })

    // The trip and charge logs answer for a year at a time and quietly cut off more.
    it('asks for a period of over a year in pieces', async () => {
      useUiSettingsStore(pinia).statsPeriod = {
        preset: 'custom',
        from: '2025-01-01',
        to: '2026-06-30',
      }
      await mountView()

      const asked = vi.mocked(tripLogApi.log).mock.calls.slice(0, 2)
      expect(asked.map(([, from]) => new Date(from).getFullYear())).toEqual([2025, 2026])
      expect(asked[1]![1]).toBe(asked[0]![2])
    })
  })

  it('shows a plain hybrid its fuel, without a range or charging cost', async () => {
    vi.mocked(vehicleApi.dailyStats).mockImplementation(everyDay)

    const wrapper = await mountView()

    const labels = wrapper.findAll('.stats-tiles .stat-tile__label').map((l) => l.text())
    expect(labels).toEqual(['Distance', 'Consumption', 'Fuel used'])
  })
})
