import type { Being, Needing, AgentFacets } from './facets'

/* ---------------------------------------------------------------------------
   Tokens — 081 §7. No component carries a colour.
   --------------------------------------------------------------------------- */

/**
 * The underline's colour, per BEING.
 *
 * ⚠️ **`closing` is `--muted` and not the poster's orange**, because orange is `--auto` and belongs
 * to the auto-approve session that never asks. A second meaning for it would break the one place
 * this app shouts. `closing` carries its own weight with motion instead.
 */
export const BEING_TOKEN: Record<Being, string> = {
  unstarted: '--faint',
  starting: '--accent',
  live: '--accent',
  silent: '--waiting',
  closing: '--muted',
  ended: '--faint',
  errored: '--danger',
}

export const NEEDING_TOKEN: Record<Needing, string> = {
  permission: '--waiting',
  question: '--accent',
  plan: '--success',
}

export const NEEDING_GLYPH: Record<Needing, string> = {
  permission: '#i-lock',
  question: '#i-question',
  plan: '#i-check',
}

/** The neutral mark, and the ring an absent `doing` draws. No hue = no claim. */
export const UNKNOWN_TOKEN = '--faint'

/**
 * The bottom-right badge, for the two BEINGs that carry a condition worth a glyph.
 *
 * ⚠️ **The corner is deliberately NOT the top-right one**, which NEEDING owns (081 collision A).
 * `errored + permission` therefore draws BOTH facts rather than picking one; it is safe because
 * BEING is a single value, so the clock and the `!` can never want the same corner.
 *
 * ⚠️ **The clock means "time is ELAPSING on a live turn"** — it counts up. That is why 077's queued
 * message moved to a pause: a message held before send is not elapsing, and one glyph meaning both
 * was the collision (081 collision B).
 */
const CONDITION_BADGE = {
  silent: { glyph: '#i-clock', token: '--waiting' },
  errored: { glyph: '#i-bang', token: '--danger' },
} as const satisfies Partial<Record<Being, { glyph: string; token: string }>>

export function beingCondition(being: Being | undefined): { glyph: string; token: string } | null {
  if (being === 'silent' || being === 'errored') return CONDITION_BADGE[being]
  return null
}

export interface Underline {
  token: string
  /** Dotted: a state that is not steadily running. */
  dotted: boolean
  /** The only motion in the component — and `prefers-reduced-motion` removes it. */
  pulse: boolean
}

export function underlineFor(being: Being): Underline {
  return {
    token: BEING_TOKEN[being],
    dotted: being === 'silent' || being === 'starting' || being === 'unstarted',
    pulse: being === 'starting' || being === 'closing',
  }
}

/* ---------------------------------------------------------------------------
   Size, and the floor
   --------------------------------------------------------------------------- */

/**
 * Eight sizes, xl → dot. The name is what callers use; the number is what the CSS gets.
 *
 * Retain `xl` as an available size even though current callers use `hero`. An unused supported size is different from an impossible state.
 */
export const SIZES = {
  xl: 128,
  hero: 96,
  card: 60,
  /** As tall as the two lines of a conversation's header, with its underline. */
  header: 46,
  row: 40,
  avatar: 28,
  compact: 24,
  dot: 16,
} as const

export type SizeName = keyof typeof SIZES

/**
 * Below this the illustration is mud, so the avatar stops being an avatar (081 §4).
 *
 * The floor is a NUMBER rather than a list of names, which is what makes `dot` ordinary: it is not
 * a special case in the component, it is simply the one built-in size that falls under the line.
 */
export const PLATE_FLOOR = 24

export function platePx(size: SizeName | number | undefined): number {
  if (size === undefined) return SIZES.avatar
  return typeof size === 'number' ? size : SIZES[size]
}

export function isDotOnly(px: number): boolean {
  return px < PLATE_FLOOR
}

/**
 * The ONE colour a below-floor mark gets, in priority order: **NEEDING > errored > live > silent >
 * DOING**.
 *
 * A dot can say exactly one thing, so it says the most important one and the row's own text carries
 * the word. What it must never do is fall back to a DOING colour while something is waiting — that
 * would be an unanswered card with no visible trace, which is the guarantee 063/079 §5 exist for.
 */
/**
 * What a mark says it needs a person for: the kind where it is known, else a question where it
 * waits on a person and the kind is not said. Only a glyph: the plate's name says what is known,
 * and a dot's colour stays the priority rule's, which a wait does not move.
 */
export function needsMarkOf(facets: Pick<AgentFacets, 'needing' | 'waiting'>): Needing | null {
  return facets.needing ?? (facets.waiting === 'waiting-on-a-person' ? 'question' : null)
}

export function priorityDotToken(facets: AgentFacets): string {
  if (facets.needing) return NEEDING_TOKEN[facets.needing]
  if (facets.being === 'errored') return '--danger'
  if (facets.being === 'live' || facets.being === 'starting') return '--accent'
  if (facets.being === 'silent') return '--waiting'
  if (facets.being === 'closing' || facets.being === 'ended' || facets.being === 'unstarted')
    return '--muted'
  if (facets.disconnected) return '--muted'
  if (facets.doing === undefined || facets.doing === 'unknown') return UNKNOWN_TOKEN
  if (facets.doing === 'idle') return '--ready'
  return '--accent'
}
