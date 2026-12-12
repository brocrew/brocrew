import { expect, it } from 'vitest'
import { nextHourlyTime } from '../src/main/runtime/scheduled-work-time'

it('uses millisecond precision without a policy minimum', () => {
  expect(nextHourlyTime(1e-12, 1000)).toBe(1001)
})

it('delivers the final representable occurrence without keeping an invalid next date', () => {
  const last = 8_640_000_000_000_000
  expect(nextHourlyTime(2, last - 7_200_000)).toBe(last)
  expect(nextHourlyTime(2, last, last)).toBeNull()
})

it('advances beyond a deadline admitted before the clock stepped back', () => {
  expect(nextHourlyTime(2, 999, 1000)).toBe(7_201_000)
})
