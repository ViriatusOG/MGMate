/** The axes and SVG paths the statistics page's charts are drawn from. */

export interface Axis {
  min: number
  max: number
  ticks: number[]
}

/** An axis in round steps that holds `min` to `max`, with about `count` of them. */
export function roundAxis(min: number, max: number, count = 4): Axis {
  const span = max - min || Math.abs(max) || 1
  const raw = span / count
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = ([1, 2, 2.5, 5, 10].find((f) => raw / power <= f + 1e-9) ?? 10) * power
  const from = Math.floor(min / step + 1e-9)
  const to = Math.max(from + 1, Math.ceil(max / step - 1e-9))
  const ticks = Array.from({ length: to - from + 1 }, (_, i) =>
    Number(((from + i) * step).toPrecision(12)),
  )
  return { min: ticks[0]!, max: ticks[ticks.length - 1]!, ticks }
}

/** How many decimals an axis needs so that no two of its ticks read the same. */
export function tickDecimals(ticks: readonly number[], most = 2): number {
  for (let decimals = 0; decimals < most; decimals++) {
    if (ticks.every((v) => Math.abs(v - Number(v.toFixed(decimals))) < 1e-9)) return decimals
  }
  return most
}

export type XY = readonly [number, number | null]

const n = (value: number) => value.toFixed(1)

/** A line through the points, straight across the ones without a value. */
export function linePath(points: readonly XY[]): string {
  let path = ''
  for (const [x, y] of points) if (y !== null) path += `${path ? 'L' : 'M'}${n(x)} ${n(y)}`
  return path
}

/** The area between two lines, where both have a value. */
export function bandPath(low: readonly XY[], high: readonly XY[]): string {
  const both = low.flatMap(([x, y], i) => {
    const top = high[i]?.[1] ?? null
    return y === null || top === null ? [] : [{ x, y, top }]
  })
  if (both.length < 2) return ''
  const upper = linePath(both.map((p) => [p.x, p.top]))
  const lower = linePath([...both].reverse().map((p) => [p.x, p.y]))
  return `${upper}${lower.replace('M', 'L')}Z`
}

/** A bar from `base` up to `y`, with its top corners rounded unless another bar stands on it. */
export function barPath(x: number, width: number, y: number, base: number, rounded = true): string {
  const height = base - y
  if (height < 0.5) return ''
  const r = rounded ? Math.min(3, width / 2, height) : 0
  return `M${n(x)} ${n(base)}V${n(y + r)}q0 ${n(-r)} ${n(r)} ${n(-r)}H${n(x + width - r)}q${n(r)} 0 ${n(r)} ${n(r)}V${n(base)}Z`
}

export function dotPath(x: number, y: number, r: number): string {
  return `M${n(x - r)} ${n(y)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`
}
