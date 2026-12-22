import { describe, it, expect } from 'vitest'
import { latestCall } from '@/utils/async'

describe('latestCall', () => {
  it('numbers each call, and only the newest one is current', () => {
    const calls = latestCall()
    const first = calls.begin()
    const second = calls.begin()

    expect(calls.isCurrent(first)).toBe(false)
    expect(calls.isCurrent(second)).toBe(true)
  })

  it('supersede drops the call in flight without starting a new one', () => {
    const calls = latestCall()
    const only = calls.begin()

    calls.supersede()

    expect(calls.isCurrent(only)).toBe(false)
  })
})
