import { describe, it, expect } from 'vitest'
import { bandPath, barPath, linePath, roundAxis, tickDecimals } from '@/utils/chartShapes'

describe('roundAxis', () => {
  it('holds the values in round steps', () => {
    expect(roundAxis(0, 184).ticks).toEqual([0, 50, 100, 150, 200])
    expect(roundAxis(2.21, 2.57)).toMatchObject({ min: 2.2, max: 2.6 })
    expect(roundAxis(-3, 12).ticks).toEqual([-5, 0, 5, 10, 15])
  })

  it('still has a height when every value is the same', () => {
    for (const value of [0, 5, 12.6]) {
      const axis = roundAxis(value, value)
      expect(axis.max).toBeGreaterThan(axis.min)
    }
  })
})

describe('tickDecimals', () => {
  it('gives as many decimals as the steps need', () => {
    expect(tickDecimals([0, 50, 100])).toBe(0)
    expect(tickDecimals([2.2, 2.4])).toBe(1)
    expect(tickDecimals([2, 2.25, 2.5])).toBe(2)
  })
})

describe('paths', () => {
  it('draws a line straight across a point without a value', () => {
    expect(
      linePath([
        [0, null],
        [10, 5],
        [20, null],
        [30, 7],
      ]),
    ).toBe('M10.0 5.0L30.0 7.0')
  })

  it('fills between two lines only where both have a value', () => {
    const low = [
      [0, 9],
      [10, 8],
      [20, null],
    ] as const
    const high = [
      [0, 1],
      [10, 2],
      [20, 3],
    ] as const

    expect(bandPath(low, high)).toBe('M0.0 1.0L10.0 2.0L10.0 8.0L0.0 9.0Z')
    expect(bandPath(low.slice(0, 1), high.slice(0, 1))).toBe('')
  })

  it('draws no bar for next to nothing', () => {
    expect(barPath(0, 10, 99.8, 100)).toBe('')
    expect(barPath(0, 10, 50, 100)).toMatch(/^M0\.0 100\.0V53\.0/)
  })
})
