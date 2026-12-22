import { describe, it, expect, beforeEach } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import en from '@/locales/en.json'
import type { DailyStat } from '@/services/vehicleApi'
import type { VehicleType } from '@/stores/vehicle'
import { useUiSettingsStore } from '@/stores/settingsUi'
import type { StatsBucket } from '@/utils/statistics'
import {
  useDailyEnergyChart,
  useLevelChart,
  useTyreChart,
  type LevelKind,
} from '@/composables/useStatisticsCharts'

function day(date: string, values: Partial<DailyStat> = {}): DailyStat {
  return {
    date,
    evSocPercent: null,
    fuelLevelPercent: null,
    tyrePressureFrontLeft: null,
    tyrePressureFrontRight: null,
    tyrePressureRearLeft: null,
    tyrePressureRearRight: null,
    batteryVoltage: null,
    counterTotal: null,
    ...values,
  }
}

function bucket(key: string, days: DailyStat[]): StatsBucket {
  return { key, start: new Date(`${key}T00:00:00`), days }
}

/** Runs a chart's composable inside a component, as useI18n needs, and hands back what it made. */
function inComponent<T>(use: () => T): T {
  const i18n = createI18n({ legacy: false, locale: 'en', messages: { en } })
  const result: { made: T | null } = { made: null }
  mount(
    defineComponent({
      setup() {
        result.made = use()
        return () => h('div')
      },
    }),
    { global: { plugins: [i18n] } },
  )
  return result.made!
}

const tyreChart = (buckets: StatsBucket[] = TWO_DAYS) =>
  inComponent(() => useTyreChart(ref(buckets), ref('day'))).value

const energyChart = (type: VehicleType, buckets: StatsBucket[] = TWO_DAYS) =>
  inComponent(() => useDailyEnergyChart(ref(buckets), ref('day'), ref(type))).value

const TWO_DAYS = [
  bucket('2026-10-14', [
    day('2026-10-14', { evSocPercent: 60, tyrePressureFrontLeft: 2.4, counterTotal: 5 }),
  ]),
  bucket('2026-10-15', [
    day('2026-10-15', { evSocPercent: 40, tyrePressureFrontLeft: 2.2, counterTotal: 7 }),
  ]),
]

describe('useDailyEnergyChart', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it.each(['bev', 'phev'] as const)('adds up each point of a %s in kWh', (type) => {
    const c = energyChart(type)!

    expect(c.title).toBe(en.statistics.energyChart.day)
    expect(c.data.datasets[0]!.data).toEqual([5, 7])
  })

  it("shows a plain hybrid's counter as fuel", () => {
    expect(energyChart('hev')!.icon).toBe('gas-pump')
  })

  it('waits for the drivetrain to be known', () => {
    expect(energyChart('unknown')).toBeNull()
  })
})

describe('useTyreChart', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useUiSettingsStore().units = { ...useUiSettingsStore().units, pressure: 'bar' }
  })

  // Without this it answered only when the pointer was exactly on a dot of two pixels.
  it('answers wherever it is pointed at', () => {
    expect(tyreChart().options.interaction).toEqual({ mode: 'index', intersect: false })
  })

  // A canvas draws in whatever colours it is given; left alone, Chart.js greys suit neither theme.
  it("draws axes, grid and legend in the theme's chart colours", () => {
    document.documentElement.style.setProperty('--chart-text', '#5a6a7e')
    document.documentElement.style.setProperty('--chart-grid', '#cdd5df')
    const options = tyreChart().options as {
      plugins: { legend: { labels: { color: string } } }
      scales: Record<'x' | 'y', { ticks: { color: string }; grid: { color: string } }>
    }
    document.documentElement.style.removeProperty('--chart-text')
    document.documentElement.style.removeProperty('--chart-grid')

    expect(options.plugins.legend.labels.color).toBe('#5a6a7e')
    expect(options.scales.x.ticks.color).toBe('#5a6a7e')
    expect(options.scales.y.ticks.color).toBe('#5a6a7e')
    expect(options.scales.x.grid.color).toBe('#cdd5df')
    expect(options.scales.y.grid.color).toBe('#cdd5df')
  })

  it('names the tyres in the interface language', () => {
    const labels = tyreChart().data.datasets.map((d) => d.label)

    expect(labels).toEqual([
      'FL (bar)',
      'FR (bar)',
      'RL (bar)',
      'RR (bar)',
      'Recommended',
      'Warning',
    ])
  })

  it("draws MG's recommended pressure across the tyre chart, in the chosen unit", () => {
    useUiSettingsStore().units = { ...useUiSettingsStore().units, pressure: 'psi' }

    const recommended = tyreChart().data.datasets.find((d) => d.label === 'Recommended')!

    expect((recommended.data as number[]).map((v) => Math.round(v))).toEqual([36, 36])
  })

  it('draws the pressure set for the season in use, named after the season', () => {
    useUiSettingsStore().tyrePressures = {
      season: 'winter',
      summer: { frontBar: 2.5, rearBar: 2.5 },
      winter: { frontBar: 2.7, rearBar: 2.7 },
    }

    const line = tyreChart().data.datasets.find((d) => d.label === 'Recommended (winter)')!

    expect(line.data).toEqual([2.7, 2.7])
  })

  it('draws front and rear apart when they differ', () => {
    useUiSettingsStore().tyrePressures = {
      season: 'summer',
      summer: { frontBar: 2.4, rearBar: 2.8 },
      winter: { frontBar: 2.6, rearBar: 2.6 },
    }

    const labels = tyreChart().data.datasets.map((d) => d.label)

    expect(labels).toContain('Recommended front (summer)')
    expect(labels).toContain('Recommended rear (summer)')
  })

  it('shows tyre pressure in the chosen unit', () => {
    useUiSettingsStore().units = { ...useUiSettingsStore().units, pressure: 'psi' }

    const frontLeft = tyreChart().data.datasets[0]!

    expect(frontLeft.label).toBe('FL (psi)')
    expect((frontLeft.data as number[]).map((v) => Math.round(v))).toEqual([35, 32])
  })
})

describe('useLevelChart', () => {
  function levelChart(level: LevelKind, buckets: StatsBucket[]) {
    return inComponent(() => useLevelChart(ref(buckets), ref('day'), ref(level))).value
  }

  beforeEach(() => setActivePinia(createPinia()))

  it('draws the tank on its own, per point', () => {
    const c = levelChart('fuel', [
      bucket('2026-10-14', [day('2026-10-14', { fuelLevelPercent: 70, evSocPercent: 50 })]),
      bucket('2026-10-15', [day('2026-10-15', { fuelLevelPercent: 64, evSocPercent: 55 })]),
    ])

    expect(c.title).toBe(en.vehicle.fuel)
    expect(c.data.datasets).toHaveLength(1)
    expect(c.data.datasets[0]!.data).toEqual([70, 64])
    expect(c.hasReadings).toBe(true)
  })

  it('has nothing to draw when the car reported none of the level', () => {
    expect(levelChart('fuel', TWO_DAYS).hasReadings).toBe(false)
    expect(levelChart('battery', TWO_DAYS).hasReadings).toBe(true)
  })
})
