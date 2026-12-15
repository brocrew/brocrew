import type { AttentionRequest } from './attention'
import { counted } from '../../../shared/count-words'

export interface HomeAttention {
  live: number
  onlyYou: number
  unread: boolean
  /** Main's count when given, else `live + onlyYou`. */
  total: number
  quiet: boolean
  stat: string
  statTone: 'ok' | 'waiting'
  intro: string
}

/** Use only when every waiting item is a permission request; the caller checks that. */
export function permissionsIntro(count: number): string {
  return count === 1
    ? '1 request needs your permission.'
    : `${String(count)} requests need your permission.`
}

function items(count: number): string {
  return counted(count, 'item')
}

export function homeAttention(world: {
  requests: readonly AttentionRequest[]
  /**
   * Pass the persons queue's `mayBeShort`: a list that may be short forbids `quiet`
   * but adds to no count.
   */
  unread?: boolean
  /**
   * Optional for tests; production callers pass it, or the drawn rows (and so `quiet`) miss the
   * person's queue.
   */
  onlyYou?: number
  /**
   * Main process's count, as the rail badge and Dock show it; when given it is `total`.
   * `null` falls back to the drawn rows.
   */
  counted?: number | null
}): HomeAttention {
  const live = world.requests.length
  const onlyYou = world.onlyYou ?? 0
  const unread = world.unread ?? false
  const drawn = live + onlyYou
  const total = world.counted ?? drawn
  // Main's count and the drawn rows must both be zero: they can briefly differ after an arrival
  // or an answer.
  const quiet = total === 0 && drawn === 0 && !unread

  return {
    live,
    onlyYou,
    unread,
    total,
    quiet,
    // Not quiet with total 0 means a list may be short or main's count and the drawn rows differ,
    // so no number is given.
    stat: quiet ? 'All clear' : total === 0 ? 'Not known' : items(total),
    statTone: quiet ? 'ok' : 'waiting',
    intro: quiet
      ? 'Nothing here is blocked on an answer from you.'
      : drawn === 0
        ? unread
          ? 'Couldn’t read one list. Nothing else here needs you.'
          : 'Something waiting on you is still being read.'
        : live > 0
          ? 'Answer here, or open the card for the full disclosure.'
          : // Names no kind of item: onlyYou mixes several kinds.
            `${items(onlyYou)} below ${onlyYou === 1 ? 'is' : 'are'} waiting on you.`,
  }
}
