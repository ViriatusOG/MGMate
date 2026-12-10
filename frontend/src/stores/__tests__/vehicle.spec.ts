import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useVehicleStore } from '@/stores/vehicle'
import { useUiSettingsStore } from '@/stores/settingsUi'
import { vehicleApi } from '@/services/vehicleApi'
import type {
  Vehicle,
  TelemetrySnapshot,
  DailyStat,
  Trip,
  TripSummary,
} from '@/services/vehicleApi'

vi.mock('@/services/vehicleApi', () => ({
  vehicleApi: {
    list: vi.fn<() => Promise<Vehicle[]>>().mockResolvedValue([]),
    status: vi.fn<() => Promise<TelemetrySnapshot | null>>().mockResolvedValue(null),
    config: vi.fn<() => Promise<Record<string, string>>>().mockResolvedValue({}),
    dailyStats: vi.fn<() => Promise<DailyStat[]>>().mockResolvedValue([]),
    trips: vi.fn<() => Promise<Trip[]>>().mockResolvedValue([]),
    tripSummaries: vi.fn<() => Promise<TripSummary[]>>().mockResolvedValue([]),
    latestTrip: vi.fn<() => Promise<Trip | undefined>>().mockResolvedValue(undefined),
    sendCommand: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  },
}))

function vehicle(vehicleType: Vehicle['vehicleType']): Vehicle {
  return {
    id: 1,
    vin: 'FAKEVN00000000001',
    model: 'MG',
    series: null,
    createdAt: '2026-01-01T00:00:00Z',
    vehicleType,
    hvBatteryCapacityKwh: null,
    supportsTargetSoc: false,
    licensePlate: null,
  }
}

describe('useVehicleStore - detectedVehicleType', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('returns unknown before any vehicle has been fetched', () => {
    const store = useVehicleStore()
    expect(store.detectedVehicleType).toBe('unknown')
  })

  it('reports the type the API detected for the active vehicle', () => {
    const store = useVehicleStore()
    store.vehicles = [vehicle('phev')]
    expect(store.detectedVehicleType).toBe('phev')
  })

  it('returns unknown when the API could not detect a type', () => {
    const store = useVehicleStore()
    store.vehicles = [vehicle('unknown')]
    expect(store.detectedVehicleType).toBe('unknown')
  })
})

describe('useVehicleStore - activeVehicle', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('is null while the vehicle list is empty', () => {
    const store = useVehicleStore()
    expect(store.activeVehicle).toBeNull()
    expect(store.activeVin).toBeNull()
  })

  it('is the first vehicle in the list', () => {
    const store = useVehicleStore()
    store.vehicles = [vehicle('bev'), { ...vehicle('hev'), id: 2, vin: 'FAKEVN00000000002' }]
    expect(store.activeVehicle?.id).toBe(1)
    expect(store.activeVin).toBe('FAKEVN00000000001')
  })

  it("is called what the owner named it under Settings, and MG's name again once that is cleared", () => {
    const store = useVehicleStore()
    const settings = useUiSettingsStore()
    // The server already answers with the owner's name; the reported one comes beside it.
    store.vehicles = [{ ...vehicle('bev'), model: 'Old name', reportedModel: 'MG4 ELECTRIC 2025' }]

    settings.carName = 'MG4 EV 2026'
    expect(store.activeVehicle?.model).toBe('MG4 EV 2026')

    settings.carName = null
    expect(store.activeVehicle?.model).toBe('MG4 ELECTRIC 2025')
  })

  it('keeps the name of a server that sends no reported model', () => {
    const store = useVehicleStore()
    store.vehicles = [vehicle('bev')]
    expect(store.activeVehicle?.model).toBe('MG')
  })
})

describe('useVehicleStore - effectiveVehicleType', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  it('follows the detected type while the override is auto', () => {
    const store = useVehicleStore()
    store.vehicles = [vehicle('phev')]
    expect(store.effectiveVehicleType).toBe('phev')
  })

  it('uses the manual override when one is set', () => {
    const store = useVehicleStore()
    const ui = useUiSettingsStore()
    store.vehicles = [vehicle('phev')]
    ui.vehicleTypeOverride = 'hev'
    expect(store.effectiveVehicleType).toBe('hev')
  })
})

describe('useVehicleStore - hvBatteryCapacityKwh', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('is null before a vehicle is fetched and when the deployment configured none', () => {
    const store = useVehicleStore()
    expect(store.hvBatteryCapacityKwh).toBeNull()

    store.vehicles = [vehicle('hev')]
    expect(store.hvBatteryCapacityKwh).toBeNull()
  })

  it('reports the configured capacity for the active vehicle', () => {
    const store = useVehicleStore()
    store.vehicles = [{ ...vehicle('hev'), hvBatteryCapacityKwh: 1.83 }]
    expect(store.hvBatteryCapacityKwh).toBe(1.83)
  })
})

describe('useVehicleStore - fetchVehicles', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('populates vehicles on success', async () => {
    const { vehicleApi } = await import('@/services/vehicleApi')
    vi.mocked(vehicleApi.list).mockResolvedValue([
      {
        id: 1,
        vin: 'FAKEVN00000000002',
        model: 'MG ZS EV',
        series: null,
        createdAt: '',
        vehicleType: 'bev',
        hvBatteryCapacityKwh: null,
        supportsTargetSoc: false,
        licensePlate: null,
      },
    ])
    const store = useVehicleStore()
    await store.fetchVehicles()
    expect(store.vehicles).toHaveLength(1)
    const firstVehicle = store.vehicles[0]
    expect(firstVehicle).toBeDefined()
    if (!firstVehicle) throw new Error('Expected first vehicle to exist')
    expect(firstVehicle.vin).toBe('FAKEVN00000000002')
  })

  it('sets error on failure', async () => {
    const { vehicleApi } = await import('@/services/vehicleApi')
    vi.mocked(vehicleApi.list).mockRejectedValue(new Error('Network error'))
    const store = useVehicleStore()
    await store.fetchVehicles()
    expect(store.vehiclesError?.message).toContain('Network error')
    expect(store.vehicles).toHaveLength(0)
  })

  it('clears loading flag after fetch completes', async () => {
    const store = useVehicleStore()
    await store.fetchVehicles()
    expect(store.loading).toBe(false)
  })
})

describe('useVehicleStore - applyCommandResult', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('is null before the gateway has answered anything', () => {
    expect(useVehicleStore().lastCommandResult).toBeNull()
  })

  it('holds the latest answer for the command composables to pick up', () => {
    const store = useVehicleStore()
    const result = { command: 'lock', success: false, detail: 'vehicle is not online' }

    store.applyCommandResult(result)

    expect(store.lastCommandResult).toEqual(result)
  })
})

describe('useVehicleStore - trips for the dashboard and statistics', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('keeps the latest trip, and none when the vehicle has none', async () => {
    const store = useVehicleStore()
    const latest = { index: 0, id: null, points: [] } as unknown as Trip
    vi.mocked(vehicleApi.latestTrip).mockResolvedValueOnce(latest)

    await store.fetchLatestTrip('FAKEVN00000000001')
    expect(store.latestTrip).toEqual(latest)

    vi.mocked(vehicleApi.latestTrip).mockResolvedValueOnce(undefined)
    await store.fetchLatestTrip('FAKEVN00000000001')
    expect(store.latestTrip).toBeNull()
  })

  it('drops the latest trip as soon as another vehicle is asked for', async () => {
    const store = useVehicleStore()
    const latest = { index: 0, id: null, points: [] } as unknown as Trip
    vi.mocked(vehicleApi.latestTrip).mockResolvedValueOnce(latest)

    await store.fetchLatestTrip('FAKEVN00000000001')
    expect(store.latestTrip).toEqual(latest)

    // A fetch for another car that has not answered yet: the first car's trip must not stay on
    // the page under the second car's, neither while the fetch is in flight nor if it fails.
    let answer!: (trip: Trip | undefined) => void
    vi.mocked(vehicleApi.latestTrip).mockImplementationOnce(
      () => new Promise<Trip | undefined>((resolve) => (answer = resolve)),
    )
    const pending = store.fetchLatestTrip('FAKEVN00000000002')
    expect(store.latestTrip).toBeNull()

    answer(undefined)
    await pending
    expect(store.latestTrip).toBeNull()
  })

  it('keeps trip summaries apart from the map trips', async () => {
    const store = useVehicleStore()
    const summaries = [{ index: 0, id: 1, distanceKm: 12 }] as unknown as TripSummary[]
    vi.mocked(vehicleApi.tripSummaries).mockResolvedValueOnce(summaries)

    await store.fetchTripSummaries('FAKEVN00000000001', '2026-01-01T00:00:00Z')

    expect(store.tripSummaries).toEqual(summaries)
    expect(store.trips).toEqual([])
  })
})

describe('useVehicleStore - only the newest request writes the store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  function deferred<T>() {
    let resolve!: (value: T) => void
    let reject!: (reason: unknown) => void
    const promise = new Promise<T>((res, rej) => {
      resolve = res
      reject = rej
    })
    return { promise, resolve, reject }
  }

  it('keeps the second period of trips when the first answer lands last', async () => {
    const store = useVehicleStore()
    const first = deferred<Trip[]>()
    const second = deferred<Trip[]>()
    vi.mocked(vehicleApi.trips)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
    const week = [{ index: 0, id: 1 }] as unknown as Trip[]
    const month = [{ index: 0, id: 2 }] as unknown as Trip[]

    const a = store.fetchTrips('FAKEVN00000000001', 'week')
    const b = store.fetchTrips('FAKEVN00000000001', 'month')
    second.resolve(month)
    await b
    first.resolve(week)
    await a

    expect(store.trips).toEqual(month)
  })

  it('does not show the error of a request that was superseded', async () => {
    const store = useVehicleStore()
    const first = deferred<DailyStat[]>()
    vi.mocked(vehicleApi.dailyStats).mockReturnValueOnce(first.promise).mockResolvedValueOnce([])

    const a = store.fetchDailyStats('FAKEVN00000000001', '2026-01-01', '2026-01-07')
    await store.fetchDailyStats('FAKEVN00000000001', '2026-01-01', '2026-01-31')
    first.reject(new Error('timeout'))
    await a

    expect(store.dailyStatsError).toBeNull()
    expect(store.loading).toBe(false)
  })

  it('does not let a status answer replace a newer pushed snapshot', async () => {
    const store = useVehicleStore()
    const pending = deferred<TelemetrySnapshot>()
    vi.mocked(vehicleApi.status).mockReturnValueOnce(pending.promise)
    const pushed = { soc: 80 } as unknown as TelemetrySnapshot

    const fetching = store.fetchStatus('FAKEVN00000000001')
    store.applyLiveStatus(pushed)
    pending.resolve({ soc: 70 } as unknown as TelemetrySnapshot)
    await fetching

    expect(store.currentStatus).toEqual(pushed)
  })
})
