import { onBeforeUnmount, ref, watch, type Ref } from 'vue'

/**
 * How wide an element is, in whole pixels, kept up to date as it changes: an SVG chart is drawn to
 * its card rather than scaled to it, so its text stays the size of the page's. `fallback` until it
 * is measured, and where there is no layout to measure. The element may come and go.
 */
export function useElementWidth(element: Ref<HTMLElement | null>, fallback = 600): Ref<number> {
  const width = ref(fallback)

  function measure() {
    const measured = Math.round(element.value?.clientWidth ?? 0)
    if (measured > 0) width.value = measured
  }

  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
  watch(
    element,
    (now, before) => {
      if (before) observer?.unobserve(before)
      if (!now) return
      measure()
      observer?.observe(now)
    },
    { flush: 'post', immediate: true },
  )
  onBeforeUnmount(() => observer?.disconnect())

  return width
}
