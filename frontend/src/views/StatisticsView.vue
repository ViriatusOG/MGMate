<script setup lang="ts">
import '@/assets/statistics.css'
import { onMounted, computed, defineAsyncComponent, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useVehicleStore } from '@/stores/vehicle'
import { useCommutePlacesStore } from '@/stores/commutePlaces'
import { useDashboardSettingsStore } from '@/stores/settingsDashboard'
import { useUiSettingsStore } from '@/stores/settingsUi'
import { defaultStatsInsights, defaultStatsCharts } from '@/stores/settingsShared'
import type { StatsInsightId, StatsChartId } from '@/stores/settingsShared'
import type { Quantity } from '@/utils/units'
import { LMap, LMarker } from '@vue-leaflet/vue-leaflet'
import { fitToPoints, type LeafletMap } from '@/utils/leaflet'
import { useLeafletMap } from '@/composables/useLeafletMap'
import { useBasemap } from '@/composables/useBasemap'
import CardInfoWrap from '@/components/CardInfoWrap.vue'
import DetailModal from '@/components/DetailModal.vue'
import ToolbarPanel from '@/components/ToolbarPanel.vue'
import StatsPeriodFilter from '@/components/StatsPeriodFilter.vue'
import StatsPeriodChips from '@/components/StatsPeriodChips.vue'
import StatsFigureTiles from '@/components/StatsFigureTiles.vue'
import StatsExplorer from '@/components/StatsExplorer.vue'
import StatsDayPanel from '@/components/StatsDayPanel.vue'
import StatsFindings from '@/components/StatsFindings.vue'
import StatsConsumptionChart from '@/components/StatsConsumptionChart.vue'
import StatsDrivePattern, {
  BLOCK_HOURS,
  type PatternCell,
} from '@/components/StatsDrivePattern.vue'
import StatsHealthCharts from '@/components/StatsHealthCharts.vue'
import StatsMonthTable from '@/components/StatsMonthTable.vue'
import SkeletonCard from '@/components/SkeletonCard.vue'
import SkeletonChart from '@/components/SkeletonChart.vue'
import StatusCard from '@/components/StatusCard.vue'
import type EditableCardGridComponent from '@/components/EditableCardGrid.vue'
import { DAY_MONTH, formatDate, formatDateTime, formatHour, formatNumber } from '@/utils/format'
import { startOfLocalDay } from '@/utils/dates'
import { groupingFor, resolveStatsPeriod, type StatsGrouping } from '@/utils/statsPeriod'
import { chargeEnergy, billedKwh } from '@/utils/charges'
import { chargeCost, chargePlace, formatMoney } from '@/utils/tariff'
import { burnsFuel, mayPlugIn } from '@/utils/vehicleType'
import { commutePlaceAt } from '@/utils/commutePlaces'
import { cityName, coordinateLabel, streetName } from '@/utils/places'
import type { Place } from '@/services/mapApi'
import {
  averageMovingSpeedKmh,
  batteryVoltageChange,
  hasDailyReadings,
  parkingSpots,
  peakDriveHour as peakTripHour,
} from '@/utils/statistics'
import {
  addUp,
  costPerKm,
  coversRange,
  daysIn,
  earlierRange,
  monthsOf,
  pointsOf,
  rangeDays,
  rangeShift,
  shiftRange,
  startedIn,
  statsCharges,
  statsTrips,
  type StatsFigures,
  type StatsRange,
  type StatsTrip,
} from '@/utils/statsExplorer'
import {
  statsFindings,
  TYRE_POSITIONS,
  type StatsFactor,
  type StatsFinding,
  type TyrePosition,
} from '@/utils/statsFindings'
import { useUnits } from '@/composables/useUnits'
import { useErrorMessage } from '@/composables/useErrorMessage'
import { useStatsData } from '@/composables/useStatsData'
import { useStatsMetrics, type StatsMetricId } from '@/composables/useStatsMetrics'
import { useStatsPointNames } from '@/composables/useStatsPointNames'
import ViewHeader from '@/components/ViewHeader.vue'

// Only edit mode rearranges the cards; the drag-and-drop library loads when it opens. The cast
// restores the grid's generic item type, which defineAsyncComponent does not carry over.
const EditableCardGrid = defineAsyncComponent(
  () => import('@/components/EditableCardGrid.vue'),
) as unknown as typeof EditableCardGridComponent

const { t } = useI18n()
const store = useVehicleStore()
const placesStore = useCommutePlacesStore()
const settings = useDashboardSettingsStore()
const uiSettings = useUiSettingsStore()
const units = useUnits()
const errorMessage = useErrorMessage()

const editMode = ref(false)

// ── The days on show ──────────────────────────────────────────

// The days the page loads, from its own period (the map keeps its 7, 30 or 90 days).
const period = computed(() => resolveStatsPeriod(uiSettings.statsPeriod))
const data = useStatsData(period)
const { loading, loadedAt, logError } = data

const status = computed(() => store.currentStatus)
const vehicleType = computed(() => store.effectiveVehicleType)
const isPhev = computed(() => vehicleType.value === 'phev')
const capacityKwh = computed(
  () => store.hvBatteryCapacityKwh ?? status.value?.hvTotalCapacityKwh ?? null,
)

/** A part of the period zoomed in to: everything on the page then covers those days alone. */
const zoom = ref<StatsRange | null>(null)
const range = computed<StatsRange>(() => zoom.value ?? period.value)
const grouping = computed<StatsGrouping>(() =>
  zoom.value ? groupingFor(rangeDays(zoom.value)) : period.value.grouping,
)

const periodLabel = computed(() => {
  const { first, last, since } = range.value
  // A rolling period of hours starts at a time of day, not at midnight.
  if (since)
    return `${formatDateTime(since, { ...DAY_MONTH, hour: 'numeric', minute: '2-digit' })} - ${t('statistics.period.now')}`
  const sameYear = first.getFullYear() === last.getFullYear()
  const from = formatDate(first, {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  })
  return `${from} - ${formatDate(last, { ...DAY_MONTH, year: 'numeric' })}`
})

const trips = computed(() => statsTrips(data.trips.value, vehicleType.value, capacityKwh.value))
const charges = computed(() =>
  statsCharges(data.charges.value, {
    kwh: (charge) => chargeEnergy(charge, capacityKwh.value)?.kwh ?? null,
    cost: (charge) =>
      chargeCost(
        charge,
        billedKwh(charge, capacityKwh.value),
        uiSettings.tariff,
        placesStore.chargePlaces,
      )?.amount ?? null,
    atHome: (charge) => chargePlace(charge, placesStore.chargePlaces) === 'home',
  }),
)

const figuresOf = (part: StatsRange): StatsFigures =>
  addUp(startedIn(trips.value, part), startedIn(charges.value, part), daysIn(data.days.value, part))

const rangeTrips = computed(() => startedIn(trips.value, range.value))
const rangeDaily = computed(() => daysIn(data.days.value, range.value))
const figures = computed(() => figuresOf(range.value))
const summaries = computed(() =>
  zoom.value
    ? startedIn(
        store.tripSummaries.map((trip) => ({ trip, start: new Date(trip.startedAt) })),
        zoom.value,
      ).map(({ trip }) => trip)
    : store.tripSummaries,
)

const points = computed(() => pointsOf(range.value, grouping.value))
const pointNames = useStatsPointNames(points, grouping)
const pointFigures = computed(() => points.value.map((point) => figuresOf(point.range)))
const pointDays = computed(() => points.value.map((point) => daysIn(data.days.value, point.range)))

// ── The stretch before ────────────────────────────────────────

const comparing = ref(true)
const beforeRange = computed(() => earlierRange(range.value, loadedAt.value))
const hasBefore = computed(() => comparing.value && coversRange(data.days.value, beforeRange.value))
const beforeFigures = computed(() => (hasBefore.value ? figuresOf(beforeRange.value) : null))
const shift = computed(() => rangeShift(range.value))
const pointsBefore = computed(() => {
  if (!hasBefore.value) return null
  // A rolling day ends at this hour yesterday, which only its own points know.
  const parts = range.value.since
    ? pointsOf(beforeRange.value, 'day').map((point) => point.range)
    : points.value.map((point) => shiftRange(point.range, shift.value))
  return parts.map(figuresOf)
})

// ── The chart and the day beside it ───────────────────────────

const { metrics, consumption, rangeAt } = useStatsMetrics({
  vehicleType,
  capacityKwh,
  currency: computed(() => uiSettings.tariff?.currency ?? 'GBP'),
})
const metricId = ref<StatsMetricId>('distance')
const metric = computed(
  () => metrics.value.find((m) => m.id === metricId.value) ?? metrics.value[0]!,
)

/** The point the pointer is on in any of the charts over time, which all follow it. */
const pointer = ref<number | null>(null)
const pickedKey = ref<string | null>(null)

// The one picked, else the last with a trip in it: a parked week should not open on an empty day.
const selected = computed(() => {
  const picked = points.value.findIndex((point) => point.key === pickedKey.value)
  if (picked !== -1) return picked
  const driven = pointFigures.value.map((f) => f.trips > 0).lastIndexOf(true)
  return driven !== -1 ? driven : points.value.length - 1
})
const selectedPoint = computed(() => points.value[selected.value]!)
const selectedIsLong = computed(() => rangeDays(selectedPoint.value.range) > 1)

function pick(index: number) {
  pickedKey.value = points.value[index]?.key ?? null
}

function zoomTo(part: StatsRange | null) {
  zoom.value = part && { first: part.first, last: part.last }
  pickedKey.value = null
  pointer.value = null
  cell.value = null
}

function zoomToPoints(from: number, to: number) {
  zoomTo({ first: points.value[from]!.range.first, last: points.value[to]!.range.last })
}

function endName(place: Place | null, lat: number, lng: number): string {
  const own = commutePlaceAt(placesStore.places, lat, lng)
  if (own) return own.label?.trim() || t(`tripLog.places.kind.${own.kind}`)
  const known = uiSettings.placeNamesEnabled ? place : null
  return streetName(known) ?? cityName(known) ?? coordinateLabel(lat, lng)
}

function routeName({ entry }: StatsTrip): string {
  return t('statistics.fromTo', {
    from: endName(entry.startPlace, entry.startLatitude, entry.startLongitude),
    to: endName(entry.endPlace, entry.endLatitude, entry.endLongitude),
  })
}

// ── Worth knowing, and the graphs it points to ────────────────

const shortKm = computed(() =>
  units.value.toMetric('distance', units.value.preferences.distance === 'mi' ? 5 : 8),
)
const factor = ref<StatsFactor>('temperature')
const cell = ref<PatternCell | null>(null)
const hiddenTyres = ref<TyrePosition[]>([])

const isShown = (id: StatsChartId) =>
  settings.statsCharts.some((item) => item.id === id && item.visible)

// Only what has its graph on the page: its button would lead nowhere otherwise.
const FINDING_CHART: Partial<Record<StatsFinding['id'], StatsChartId>> = {
  cold: 'consumptionTempChart',
  shortTrips: 'consumptionTempChart',
  tyre: 'tyreChart',
}
const findings = computed(() =>
  statsFindings({
    trips: rangeTrips.value,
    figures: figures.value,
    days: rangeDaily.value,
    onFuel: consumption.value.onFuel,
    shortKm: shortKm.value,
  }).filter(({ id }) => !FINDING_CHART[id] || isShown(FINDING_CHART[id])),
)

const explorerPart = ref<HTMLElement | null>(null)
const consumptionPart = ref<HTMLElement | null>(null)
const healthPart = ref<HTMLElement | null>(null)

async function goTo(part: HTMLElement | null) {
  await nextTick()
  const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  part?.scrollIntoView?.({ block: 'center', behavior: calm ? 'auto' : 'smooth' })
  part?.focus({ preventScroll: true })
}

function openFinding(finding: StatsFinding) {
  switch (finding.id) {
    case 'cold':
    case 'shortTrips':
      factor.value = finding.id === 'cold' ? 'temperature' : 'length'
      cell.value = null
      void goTo(consumptionPart.value)
      break
    case 'publicCharging':
    case 'busiestDay':
      metricId.value = finding.id === 'publicCharging' ? 'cost' : 'distance'
      void goTo(explorerPart.value)
      break
    case 'tyre':
      hiddenTyres.value = TYRE_POSITIONS.filter((position) => position !== finding.position)
      void goTo(healthPart.value)
      break
  }
}

const onlyInCell = computed(() => {
  const picked = cell.value
  if (!picked) return null
  return (trip: StatsTrip) =>
    trip.startKnown &&
    trip.weekday === picked.weekday &&
    Math.floor(trip.hour / BLOCK_HOURS) === picked.block
})
const cellName = computed(() =>
  cell.value
    ? `${formatDate(new Date(2024, 0, 1 + cell.value.weekday), { weekday: 'short' })} ${formatHour(cell.value.block * BLOCK_HOURS)}`
    : null,
)

// ── Loading ───────────────────────────────────────────────────

onMounted(data.load)
// By its days rather than its preset: "this month" and a custom period can be the same days. The
// last 24 hours also counts its start, so it differs from the custom days it shares.
watch(
  () =>
    `${period.value.first.getTime()}-${period.value.last.getTime()}-${period.value.since?.getTime() ?? ''}`,
  () => {
    zoomTo(null)
    void data.load()
  },
)
// Choosing the period that is already loaded is how one goes back to all of it.
watch(
  () => uiSettings.statsPeriod,
  () => zoomTo(null),
)

// Trip just finished: refresh stats and trip list silently
watch(
  () => store.tripJustCompleted,
  (completed) => {
    if (completed) void data.load()
  },
)

// Whether there is anything to show for the period: readings from the car, or trips.
const hasReadings = computed(() => hasDailyReadings(store.dailyStats))
const hasPeriodData = computed(
  () => hasReadings.value || store.tripSummaries.length > 0 || rangeTrips.value.length > 0,
)

// The month table, for more than a month: 30 days would only show the two halves of the months
// they straddle.
const months = computed(() =>
  rangeDays(range.value) > 31
    ? monthsOf(range.value).map((point) => ({ point, figures: figuresOf(point.range) }))
    : [],
)

// ── The small figures ─────────────────────────────────────────

const INSIGHT_ICONS: Record<StatsInsightId, string> = {
  avgTripLength: 'car-side',
  avgSpeed: 'gauge-high',
  tripCount: 'route',
  costPerDistance: 'coins',
  climateUsage: 'wind',
  commutePattern: 'clock',
  batteryVoltageTrend: 'battery-three-quarters',
  parkingLocations: 'location-dot',
  electricShare: 'leaf',
}

const peakDriveHour = computed(() => {
  const hour = peakTripHour(summaries.value)
  return hour === null ? null : formatHour(hour)
})

// Where the car is now: the one place it stood in a period without trips, if that period runs
// up to today. A period that ended earlier says nothing about where the car is now.
const standingSpot = computed(() => {
  const s = status.value
  if (s?.latitude == null || s.longitude == null) return null
  if (range.value.last.getTime() < startOfLocalDay(new Date()).getTime()) return null
  return { lat: s.latitude, lng: s.longitude }
})

// Shared with the parking-locations modal below: the insight is just this list's count.
const parkingCoordinates = computed(() => parkingSpots(summaries.value, standingSpot.value))
const parkedAllPeriod = computed(
  () => summaries.value.length === 0 && parkingCoordinates.value.length > 0,
)

const batteryVoltageDisplay = computed(() => {
  const delta = batteryVoltageChange(rangeDaily.value)
  if (delta !== null) return `${delta > 0 ? '+' : ''}${delta} V`
  const v = status.value?.batteryVoltage
  return v != null ? `${formatNumber(v)} V` : null
})

const electricShareToday = computed(() => {
  const s = status.value
  if (!s?.mileageSinceLastCharge || !s?.mileageOfTheDay || s.mileageOfTheDay === 0) return null
  return Math.min(100, Math.round((s.mileageSinceLastCharge / s.mileageOfTheDay) * 100))
})

const costPerDistance = computed(() => {
  const perKm = costPerKm(figures.value)
  if (perKm === null) return null
  // Per mile a mile's worth of kilometres.
  return formatMoney(
    perKm * units.value.toMetric('distance', 1),
    uiSettings.tariff?.currency ?? 'GBP',
    3,
  )
})

interface InsightDef {
  value: string | null
  unit?: string
  /** Whether the figure means anything for this car, and whether there is any of it to show. */
  forThisCar: boolean
  applicable: boolean
}

// An insight's value and unit from a metric figure, in the browser's units.
function measuredInsight(quantity: Quantity, metricValue: number | null, decimals?: number) {
  const m = units.value.measure(quantity, metricValue, { decimals })
  return { value: m?.value ?? null, unit: units.value.symbol(quantity) }
}

const insightDefs = computed((): Record<StatsInsightId, InsightDef> => {
  const { trips: count, km } = figures.value
  const anyCar = { forThisCar: true, applicable: hasPeriodData.value }
  const speed = averageMovingSpeedKmh(summaries.value)
  const climate = data.aggregate.value?.climateUsagePct ?? null
  return {
    avgTripLength: { ...measuredInsight('distance', count > 0 ? km / count : null), ...anyCar },
    // An average earns the decimal a live speed reading does without.
    avgSpeed: {
      ...measuredInsight('speed', speed, 1),
      forThisCar: true,
      applicable: speed !== null,
    },
    tripCount: { value: String(count), ...anyCar },
    costPerDistance: {
      value: costPerDistance.value,
      unit: `/ ${units.value.symbol('distance')}`,
      forThisCar: !consumption.value.onFuel,
      applicable: costPerDistance.value !== null,
    },
    climateUsage: {
      value: climate !== null ? `${climate}%` : null,
      forThisCar: true,
      // Counted over the whole period only, so it has nothing to say about a part of it.
      applicable: hasPeriodData.value && zoom.value === null,
    },
    commutePattern: { value: peakDriveHour.value, ...anyCar },
    batteryVoltageTrend: {
      value: batteryVoltageDisplay.value,
      forThisCar: true,
      applicable: batteryVoltageDisplay.value !== null,
    },
    parkingLocations: {
      value: String(parkingCoordinates.value.length),
      forThisCar: true,
      applicable: hasPeriodData.value || parkingCoordinates.value.length > 0,
    },
    electricShare: {
      value: electricShareToday.value !== null ? `${electricShareToday.value}%` : null,
      forThisCar: isPhev.value,
      applicable: isPhev.value && status.value != null,
    },
  }
})

const shownInsights = computed(() =>
  settings.statsInsights
    .filter((item) => item.visible && insightDefs.value[item.id].applicable)
    .map(({ id }) => ({ id, ...insightDefs.value[id] })),
)

// ── Parking locations modal ───────────────────────────────────

const parkingModalOpen = ref(false)
const { mapInstance: parkingMapInstance, bindMapReady: bindParkingMapReady } = useLeafletMap()
useBasemap(parkingMapInstance)

// The map is only drawn when there is a spot to show, so it never opens on a place of its own.
const parkingMapCenter = computed<[number, number]>(() => {
  const first = parkingCoordinates.value[0]
  return first ? [first.lat, first.lng] : [0, 0]
})

function onParkingMapReady(map: LeafletMap) {
  bindParkingMapReady(map, () => {
    fitToPoints(
      map,
      parkingCoordinates.value.map((c) => [c.lat, c.lng] as [number, number]),
      24,
    )
  })
}

function onInsightClick(id: StatsInsightId) {
  if (id === 'parkingLocations') parkingModalOpen.value = true
}

// ── Layout ────────────────────────────────────────────────────

const CHART_ICONS: Record<StatsChartId, string> = {
  findings: 'lightbulb',
  consumptionTempChart: 'snowflake',
  drivePattern: 'calendar-days',
  tyreChart: 'gauge',
  voltage12vChart: 'car-battery',
  temperatureChart: 'temperature-half',
  hybridSocChart: 'wave-square',
  evChart: 'bolt',
}
const chartTitle = (id: StatsChartId): string => {
  switch (id) {
    case 'findings':
      return t('statistics.findings.title')
    case 'consumptionTempChart':
      return t('statistics.factors.title')
    case 'drivePattern':
      return t('statistics.pattern.title')
    case 'tyreChart':
      return t('vehicle.tyres')
    case 'voltage12vChart':
      return t('statistics.voltage12vChart')
    case 'temperatureChart':
      return t('statistics.temperatureChart', { unit: units.value.symbol('temperature') })
    case 'hybridSocChart':
      return t('statistics.hybridSocChart')
    case 'evChart':
      return t('vehicle.evSoc')
  }
}
// A plain hybrid's battery is a buffer, and a car without a tank has no levels to compare.
const chartForThisCar = (id: StatsChartId) =>
  id === 'hybridSocChart'
    ? burnsFuel(vehicleType.value)
    : id !== 'evChart' || mayPlugIn(vehicleType.value)

const DRIVING: readonly StatsChartId[] = ['consumptionTempChart', 'drivePattern']
const shownCharts = computed(() =>
  settings.statsCharts
    .filter((item) => item.visible && chartForThisCar(item.id))
    .map((item) => item.id),
)
const drivingCharts = computed(() => shownCharts.value.filter((id) => DRIVING.includes(id)))
const healthCharts = computed(() =>
  shownCharts.value.filter((id) => id !== 'findings' && !DRIVING.includes(id)),
)

function resetStatsLayout() {
  settings.statsInsights = defaultStatsInsights()
  settings.statsCharts = defaultStatsCharts()
}

const skeletonInsights = computed(() => shownInsights.value.length || 4)
</script>

<template>
  <div class="view-container">
    <ViewHeader :title="t('nav.statistics')" :caption="periodLabel">
      <template #actions>
        <StatsPeriodChips />
        <ToolbarPanel>
          <StatsPeriodFilter />
        </ToolbarPanel>
        <button
          class="btn btn-sm"
          :class="editMode ? 'btn-primary' : 'btn-outline-secondary'"
          @click="editMode = !editMode"
        >
          <font-awesome-icon :icon="editMode ? 'check' : 'pen-to-square'" />
          {{ editMode ? t('dashboard.doneEditing') : t('dashboard.editLayout') }}
        </button>
      </template>
    </ViewHeader>

    <template v-if="loading">
      <div class="stat-tiles">
        <SkeletonCard v-for="m in metrics" :key="m.id" icon="chart-line" />
      </div>
      <SkeletonChart />
      <div class="status-grid stats-skeleton-figures">
        <SkeletonCard v-for="n in skeletonInsights" :key="n" icon="circle-info" />
      </div>
    </template>

    <template v-else>
      <div
        v-if="store.dailyStatsError && !status && !hasPeriodData"
        class="empty-state text-danger"
        role="alert"
      >
        {{ errorMessage(store.dailyStatsError) }}
      </div>
      <div v-else-if="!status && !hasPeriodData && !editMode" class="empty-state">
        {{ t('dashboard.noData') }}
      </div>

      <!-- Edit mode: the parts that can be moved or hidden, by name -->
      <template v-else-if="editMode">
        <h2 class="stats-heading">{{ t('statistics.layout.charts') }}</h2>
        <p class="text-muted text-sm stats-layout-hint">{{ t('statistics.layout.hint') }}</p>
        <EditableCardGrid
          v-model="settings.statsCharts"
          class="stats-edit-grid"
          :is-shown="(item) => chartForThisCar(item.id)"
          @toggle-visible="(item) => (item.visible = !item.visible)"
        >
          <template #default="{ item }">
            <div class="card-slot__placeholder">
              <font-awesome-icon :icon="CHART_ICONS[item.id]" />
              <span>{{ chartTitle(item.id) }}</span>
            </div>
          </template>
        </EditableCardGrid>

        <h2 class="stats-heading stats-heading--next">{{ t('statistics.layout.figures') }}</h2>
        <EditableCardGrid
          v-model="settings.statsInsights"
          class="status-grid status-grid--edit"
          :is-shown="(item) => insightDefs[item.id].forThisCar"
          @toggle-visible="(item) => (item.visible = !item.visible)"
        >
          <template #default="{ item }">
            <StatusCard
              v-if="insightDefs[item.id].applicable && insightDefs[item.id].value !== null"
              :icon="INSIGHT_ICONS[item.id]"
              :label="t(`statistics.insights.${item.id}`)"
              :value="insightDefs[item.id].value"
              :unit="insightDefs[item.id].unit"
            />
            <div v-else class="card-slot__placeholder">
              <font-awesome-icon :icon="INSIGHT_ICONS[item.id]" />
              <span>{{ t(`statistics.insights.${item.id}`) }}</span>
            </div>
          </template>
        </EditableCardGrid>

        <button class="btn btn-outline-secondary mt-3" @click="resetStatsLayout">
          <font-awesome-icon icon="rotate-left" />
          {{ t('dashboard.resetLayout') }}
        </button>
      </template>

      <template v-else>
        <div
          v-if="logError ?? store.dailyStatsError"
          class="empty-state text-danger stats-error"
          role="alert"
        >
          {{ errorMessage((logError ?? store.dailyStatsError)!) }}
        </div>

        <div class="stats-toolbar">
          <label class="stats-toolbar__compare">
            <input v-model="comparing" type="checkbox" />
            {{ t('statistics.compare.toggle') }}
          </label>
          <button
            v-if="zoom"
            type="button"
            class="btn btn-sm btn-primary stats-toolbar__all"
            @click="zoomTo(null)"
          >
            <font-awesome-icon icon="xmark" />
            {{ t('statistics.explorer.showAll') }}
          </button>
        </div>

        <StatsFigureTiles
          v-model="metricId"
          :metrics="metrics"
          :figures="figures"
          :before="beforeFigures"
          :comparing="comparing"
        />

        <div ref="explorerPart" class="stats-part" tabindex="-1">
          <StatsExplorer
            v-model:pointer="pointer"
            :metric="metric"
            :grouping="grouping"
            :points="pointNames"
            :figures="pointFigures"
            :before="pointsBefore"
            :days-before="shift"
            :selected="selected"
            @select="pick"
            @zoom="zoomToPoints"
            @escape="zoomTo(null)"
          >
            <StatsDayPanel
              :title="pointNames[selected]?.name ?? ''"
              :several-days="selectedIsLong"
              :zoom-label="t(`statistics.day.zoom.${grouping === 'month' ? 'month' : 'week'}`)"
              :figures="pointFigures[selected]!"
              :trips="startedIn(trips, selectedPoint.range)"
              :charges="startedIn(charges, selectedPoint.range)"
              :consumption="consumption"
              :currency="uiSettings.tariff?.currency ?? 'GBP'"
              :route-name="routeName"
              :has-earlier="selected > 0"
              :has-later="selected < points.length - 1"
              @move="(by) => pick(selected + by)"
              @zoom="zoomTo(selectedPoint.range)"
            />
          </StatsExplorer>
        </div>

        <StatsFindings
          v-if="isShown('findings') && findings.length > 0"
          class="stats-part"
          :findings="findings"
          :consumption="consumption"
          :range-at="rangeAt"
          :short-km="shortKm"
          @open="openFinding"
        />

        <section
          v-if="drivingCharts.length > 0"
          class="stats-part"
          :aria-label="t('statistics.sections.driving')"
        >
          <h2 class="stats-heading">{{ t('statistics.sections.driving') }}</h2>
          <div class="stats-driving" :class="`stats-driving--${drivingCharts.join('-')}`">
            <template v-for="id in drivingCharts" :key="id">
              <div
                v-if="id === 'consumptionTempChart'"
                :ref="(el) => (consumptionPart = el as HTMLElement | null)"
                tabindex="-1"
              >
                <CardInfoWrap
                  :title="chartTitle(id)"
                  :description="t('statistics.chartDesc.consumptionTempChart')"
                >
                  <StatsConsumptionChart
                    v-model:factor="factor"
                    :trips="rangeTrips"
                    :consumption="consumption"
                    :range-at="rangeAt"
                    :route-name="routeName"
                    :only="onlyInCell"
                    :only-name="cellName"
                    @clear="cell = null"
                  />
                </CardInfoWrap>
              </div>
              <CardInfoWrap
                v-else
                :title="chartTitle(id)"
                :description="t('statistics.chartDesc.drivePattern')"
              >
                <StatsDrivePattern v-model="cell" :trips="rangeTrips" :consumption="consumption" />
              </CardInfoWrap>
            </template>
          </div>
        </section>

        <div ref="healthPart" class="stats-part" tabindex="-1">
          <StatsHealthCharts
            v-model:pointer="pointer"
            v-model:hidden-tyres="hiddenTyres"
            :charts="healthCharts"
            :points="pointNames"
            :days="pointDays"
            :grouping="grouping"
            :selected="selected"
            @select="pick"
          />
        </div>

        <StatsMonthTable
          v-if="months.length > 1 && hasPeriodData"
          class="stats-part"
          :months="months"
          :total="figures"
          :metrics="metrics"
          @open="(point) => zoomTo(point.range)"
        />

        <section
          v-if="shownInsights.length > 0"
          class="stats-part"
          :aria-label="t('statistics.insightsSectionLabel')"
        >
          <div class="status-grid">
            <CardInfoWrap
              v-for="insight in shownInsights"
              :key="insight.id"
              :title="t(`statistics.insights.${insight.id}`)"
              :description="t(`statistics.cardDesc.${insight.id}`)"
            >
              <StatusCard
                :icon="INSIGHT_ICONS[insight.id]"
                :label="t(`statistics.insights.${insight.id}`)"
                :value="insight.value"
                :unit="insight.unit"
                :clickable="insight.id === 'parkingLocations'"
                @click="onInsightClick(insight.id)"
              />
            </CardInfoWrap>
          </div>
        </section>

        <!-- Parking locations map modal -->
        <DetailModal
          :open="parkingModalOpen"
          :title="t('statistics.insights.parkingLocations')"
          wide
          @close="parkingModalOpen = false"
        >
          <div v-if="parkingCoordinates.length === 0" class="empty-state parking-modal-empty">
            <font-awesome-icon icon="location-dot" class="parking-modal-empty__icon" />
            <p class="parking-modal-empty__title">{{ t('statistics.parking.none') }}</p>
            <p class="text-sm text-muted">{{ t('statistics.parking.noneHint') }}</p>
          </div>
          <template v-else>
            <div class="parking-modal-map">
              <LMap :zoom="15" :center="parkingMapCenter" @ready="onParkingMapReady">
                <LMarker
                  v-for="(spot, i) in parkingCoordinates"
                  :key="i"
                  :lat-lng="[spot.lat, spot.lng]"
                />
              </LMap>
            </div>
            <p class="parking-modal-hint text-sm text-muted">
              {{
                parkedAllPeriod ? t('statistics.parking.standing') : t('statistics.parking.hint')
              }}
            </p>
          </template>
        </DetailModal>
      </template>
    </template>
  </div>
</template>

<style scoped>
.parking-modal-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.35rem;
  padding: 2.5rem 1rem;
  text-align: center;
}

.parking-modal-empty__icon {
  font-size: 1.6rem;
  opacity: 0.5;
}

.parking-modal-empty__title {
  font-weight: 600;
  margin: 0;
}

.parking-modal-hint {
  margin: 0.6rem 0 0;
}

.parking-modal-map {
  height: 280px;
  width: 100%;
  border-radius: var(--radius);
  overflow: hidden;
}

@media (width >= 768px) {
  .parking-modal-map {
    height: 420px;
  }
}

/* The parts are lined up by their gaps alone, whichever of them the layout shows. */
.stats-part {
  margin: 0 0 1.5rem;
}

.stats-part:focus {
  outline: none;
}

.stats-heading {
  margin-bottom: 0.75rem;
  font-size: 1rem;
  font-weight: 700;
}

.stats-heading--next {
  margin-top: 1.5rem;
}

.stats-layout-hint {
  margin: -0.5rem 0 0.75rem;
}

.stats-skeleton-figures {
  margin-top: 1rem;
}

.stats-error {
  margin-bottom: 1rem;
}

.stats-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem 1rem;
  min-height: 2.25rem;
  margin-bottom: 0.75rem;
}

.stats-toolbar__compare {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  min-height: 2.25rem;
  font-size: 0.85rem;
  cursor: pointer;
}

.stats-toolbar__compare input {
  width: 1.1rem;
  height: 1.1rem;
  accent-color: var(--color-primary);
}

.stats-edit-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(13rem, 1fr));
  gap: 1rem;
}

.stats-driving {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1rem;
}

.stats-driving > * {
  min-width: 0;
}

/* The scattered trips need the width more than the week's grid does, on whichever side they are. */
@media (width >= 1100px) {
  .stats-driving--consumptionTempChart-drivePattern {
    grid-template-columns: minmax(0, 58fr) minmax(0, 42fr);
  }

  .stats-driving--drivePattern-consumptionTempChart {
    grid-template-columns: minmax(0, 42fr) minmax(0, 58fr);
  }
}
</style>
