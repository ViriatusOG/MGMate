import { describe, it, expect, afterEach, vi } from 'vitest'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { useUiSettingsStore } from '@/stores/settingsUi'
import {
  pressureVariant,
  useGoodTyrePressure,
  DEFAULT_TYRE_PRESSURE_THRESHOLDS,
} from '../useTyrePressureThresholds'

describe('pressureVariant', () => {
  it('returns unknown for null', () => {
    expect(pressureVariant(null, DEFAULT_TYRE_PRESSURE_THRESHOLDS)).toBe('unknown')
  })

  it('returns danger below the low threshold', () => {
    expect(pressureVariant(2.1, DEFAULT_TYRE_PRESSURE_THRESHOLDS)).toBe('danger')
  })

  it('returns warning between low and good', () => {
    expect(pressureVariant(2.4, DEFAULT_TYRE_PRESSURE_THRESHOLDS)).toBe('warning')
  })

  it('returns ok at and above good, up to high', () => {
    // MG's 36 psi, which is 2.48 bar.
    expect(pressureVariant(2.48, DEFAULT_TYRE_PRESSURE_THRESHOLDS)).toBe('ok')
    expect(pressureVariant(2.6, DEFAULT_TYRE_PRESSURE_THRESHOLDS)).toBe('ok')
    expect(pressureVariant(3.2, DEFAULT_TYRE_PRESSURE_THRESHOLDS)).toBe('ok')
  })

  it('returns danger above the high threshold', () => {
    expect(pressureVariant(3.3, DEFAULT_TYRE_PRESSURE_THRESHOLDS)).toBe('danger')
  })

  it('honours custom thresholds instead of the defaults', () => {
    const custom = { ...DEFAULT_TYRE_PRESSURE_THRESHOLDS, lowBar: 2.4, goodBar: 2.55, highBar: 2.7 }
    expect(pressureVariant(2.5, custom)).toBe('warning')
    expect(pressureVariant(2.55, custom)).toBe('ok')
  })
})

describe('useGoodTyrePressure', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("follows the account's own pressures per axle and season, else the deployment's", () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    setActivePinia(createPinia())
    const good = useGoodTyrePressure()
    expect(good.value).toEqual({ front: 2.45, rear: 2.45 })

    const pair = (frontBar: number, rearBar: number) => ({ frontBar, rearBar })
    useUiSettingsStore().tyrePressures = {
      season: 'winter',
      summer: pair(2.5, 2.5),
      winter: pair(2.7, 2.9),
    }
    expect(good.value.front).toBeCloseTo(2.65, 6)
    expect(good.value.rear).toBeCloseTo(2.85, 6)

    // Never into the red band.
    useUiSettingsStore().tyrePressures = {
      season: 'summer',
      summer: pair(2.2, 2.5),
      winter: pair(2.7, 2.9),
    }
    expect(good.value.front).toBe(2.2)
  })
})

describe('useTyrePressureThresholds', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('starts at the default thresholds and updates once the fetch resolves', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            lowBar: 2.4,
            goodBar: 2.55,
            highBar: 2.7,
            dropBar: 0.2,
            recommendedBar: 2.4,
          }),
      }),
    )

    const { useTyrePressureThresholds } = await import('../useTyrePressureThresholds')
    const thresholds = useTyrePressureThresholds()
    expect(thresholds.value).toEqual(DEFAULT_TYRE_PRESSURE_THRESHOLDS)

    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(thresholds.value).toEqual({
      lowBar: 2.4,
      goodBar: 2.55,
      highBar: 2.7,
      dropBar: 0.2,
      recommendedBar: 2.4,
    })
  })

  it('keeps the default thresholds when the fetch fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 500, json: () => Promise.resolve() }),
    )

    const { useTyrePressureThresholds } = await import('../useTyrePressureThresholds')
    const thresholds = useTyrePressureThresholds()

    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(thresholds.value).toEqual(DEFAULT_TYRE_PRESSURE_THRESHOLDS)
  })
})
