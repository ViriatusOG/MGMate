/** Resolves after `ms` milliseconds. */
export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Numbers the calls of one fetch action so only the newest one writes the store. Switching the
 * map's period twice quickly sends two requests; without this the first answer arriving last
 * would show the wrong period. `supersede` drops the call in flight without starting a new one.
 */
export function latestCall() {
  let latest = 0
  return {
    begin: () => ++latest,
    isCurrent: (call: number) => call === latest,
    supersede: () => {
      latest++
    },
  }
}
