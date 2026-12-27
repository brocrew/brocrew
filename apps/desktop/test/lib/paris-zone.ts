import type { LocalZone } from '../../src/shared/local-time'

/** Paris by its rule: summer time from the last Sunday of March to the last Sunday of October. */
export const PARIS: LocalZone = {
  before: 3_600_000,
  changes: [],
  rule: {
    standard: 3_600_000,
    daylight: {
      offset: 7_200_000,
      starts: { month: 3, week: 5, weekday: 0, time: 7_200_000 },
      ends: { month: 10, week: 5, weekday: 0, time: 10_800_000 },
    },
  },
}
