import { computed, ref, shallowRef, type Ref } from 'vue'
import { chargesApi, type ChargeSession } from '@/services/chargesApi'
import { tripLogApi, type TripLogEntry } from '@/services/tripLogApi'
import { vehicleApi, type DailyStat, type VehicleAggregateStats } from '@/services/vehicleApi'
import { useCommutePlacesStore } from '@/stores/commutePlaces'
import { useVehicleStore } from '@/stores/vehicle'
import { browserTimeZone, localDateKey } from '@/utils/dates'
import { earlierRange } from '@/utils/statsExplorer'
import { statsQuery, type ResolvedStatsPeriod } from '@/utils/statsPeriod'

// The trip and charge logs answer for a year at a time (a day over it) and quietly cut off more.
const LOG_DAYS = 365

/** A log over any stretch, asked for a year at a time. */
async function wholeLog<T>(
  fetch: (from: string, to: string) => Promise<T[]>,
  from: Date,
  to: Date,
): Promise<T[]> {
  const parts: Promise<T[]>[] = []
  let start = from
  while (start < to) {
    const next = new Date(start.getFullYear(), start.getMonth(), start.getDate() + LOG_DAYS)
    const end = next < to ? next : to
    parts.push(fetch(start.toISOString(), end.toISOString()))
    start = end
  }
  return (await Promise.all(parts)).flat()
}

/**
 * What the statistics page is worked out from: the period's trips, charges and daily readings,
 * and those of the equally long stretch before it. That stretch loads behind the page, which is
 * whole without it.
 */
export function useStatsData(period: Ref<ResolvedStatsPeriod>) {
  const store = useVehicleStore()
  const placesStore = useCommutePlacesStore()

  const loading = ref(false)
  /** The trips or charges could not be loaded, so the figures would read too low. */
  const logError = ref<Error | null>(null)
  const aggregate = ref<VehicleAggregateStats | null>(null)
  /** When the shown figures were loaded: "now" for a rolling day. */
  const loadedAt = ref(new Date())

  const periodTrips = shallowRef<TripLogEntry[]>([])
  const periodCharges = shallowRef<ChargeSession[]>([])
  const earlier = shallowRef<{
    trips: TripLogEntry[]
    charges: ChargeSession[]
    days: DailyStat[]
  } | null>(null)

  let latest = 0

  async function loadEarlier(call: number, vin: string, now: Date) {
    const before = earlierRange(period.value, now)
    const from = before.since ?? before.first
    // Up to where the period starts, so no trip is in both.
    const to = period.value.since ?? period.value.first
    try {
      const [trips, charges, days] = await Promise.all([
        wholeLog((a, b) => tripLogApi.log(vin, a, b), from, to),
        wholeLog((a, b) => chargesApi.log(vin, a, b), from, to),
        vehicleApi.dailyStats(
          vin,
          localDateKey(before.first),
          localDateKey(before.last),
          browserTimeZone(),
        ),
      ])
      if (call === latest) earlier.value = { trips, charges, days }
    } catch {
      // Without it there is nothing to compare with, which is what the page then says.
    }
  }

  async function load() {
    const call = ++latest
    loading.value = true
    try {
      await store.fetchVehicles()
      const vin = store.activeVin
      if (!vin) return
      const now = new Date()
      const query = statsQuery(period.value, now)
      const from = new Date(query.fromIso)
      const to = query.toIso ? new Date(query.toIso) : now
      let failed: Error | null = null
      const orNone = <T>(request: Promise<T[]>) =>
        request.catch((e: unknown) => {
          failed = e instanceof Error ? e : new Error(String(e))
          return [] as T[]
        })
      if (placesStore.places.length === 0) void placesStore.fetchPlaces(vin)
      const [, , , , stats, trips, charges] = await Promise.all([
        store.fetchDailyStats(vin, query.fromDate, query.toDate),
        store.fetchTripSummaries(vin, query.fromIso, query.toIso),
        store.fetchStatus(vin),
        store.fetchConfig(vin),
        vehicleApi.stats(vin, query.fromIso, query.toIso),
        orNone(wholeLog((a, b) => tripLogApi.log(vin, a, b), from, to)),
        orNone(wholeLog((a, b) => chargesApi.log(vin, a, b), from, to)),
      ])
      // A slower answer for a period since left must not replace the one on show.
      if (call !== latest) return
      aggregate.value = stats
      periodTrips.value = trips
      periodCharges.value = charges
      logError.value = failed
      loadedAt.value = now
      earlier.value = null
      void loadEarlier(call, vin, now)
    } finally {
      if (call === latest) loading.value = false
    }
  }

  // Kept as one run of days, so a stretch zoomed in to can be compared with days before it that
  // still lie within the period.
  return {
    loading,
    logError,
    aggregate,
    loadedAt,
    load,
    trips: computed(() => [...(earlier.value?.trips ?? []), ...periodTrips.value]),
    charges: computed(() => [...(earlier.value?.charges ?? []), ...periodCharges.value]),
    days: computed(() => {
      const first = store.dailyStats[0]?.date
      const before = (earlier.value?.days ?? []).filter((day) => !first || day.date < first)
      return [...before, ...store.dailyStats]
    }),
  }
}
