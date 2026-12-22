import { describe, it, expect } from 'vitest'
import { defaultStatsCharts, defaultStatsInsights, loadStatsItems } from '@/stores/settingsShared'

const earlier = [
  'evChart',
  'voltage12vChart',
  'tyreChart',
  'hybridSocChart',
  'dailyKwhChart',
  'distanceChart',
  'rangeChart',
  'temperatureChart',
  'consumptionTempChart',
]
const saved = (ids: string[], hidden: string[] = []) =>
  ids.map((id) => ({ id, visible: !hidden.includes(id) }))

describe('a saved statistics layout', () => {
  it('starts out as the default', () => {
    expect(loadStatsItems(undefined, defaultStatsCharts())).toEqual(defaultStatsCharts())
  })

  it('keeps the order and the hidden items it was left with', () => {
    const layout = [...defaultStatsInsights()].reverse()
    layout[2]!.visible = !layout[2]!.visible

    expect(loadStatsItems(layout, defaultStatsInsights())).toEqual(layout)
  })

  it('gives way to the new page when nobody had arranged the old one', () => {
    expect(loadStatsItems(saved(earlier), defaultStatsCharts())).toEqual(defaultStatsCharts())
  })

  it('carries over what someone had arranged, and adds what is new', () => {
    const items = loadStatsItems(saved(earlier, ['tyreChart']), defaultStatsCharts())

    expect(items.map((i) => i.id).slice(0, 3)).toEqual(['evChart', 'voltage12vChart', 'tyreChart'])
    expect(items.find((i) => i.id === 'tyreChart')!.visible).toBe(false)
    expect(items.find((i) => i.id === 'findings')!.visible).toBe(true)
    expect(items.map((i) => i.id).sort()).toEqual(
      defaultStatsCharts()
        .map((i) => i.id)
        .sort(),
    )
  })

  it('ignores what it does not know, and anything listed twice', () => {
    const items = loadStatsItems(
      [{ id: 'findings' }, { id: 'findings' }, { id: 'nonsense' }, null, 3],
      defaultStatsCharts(),
    )

    expect(items).toHaveLength(defaultStatsCharts().length)
  })
})
