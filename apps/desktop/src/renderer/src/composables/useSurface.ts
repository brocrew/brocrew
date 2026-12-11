import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'
import type { SessionSnapshot, SessionStore } from '../lib/session-store'

/**
 * Which surface is on screen and who may change it. An election that finds no conversation
 * sets place to the launcher, so later elections leave it alone. An async caller takes the
 * surface only if the view has not changed since it asked (showConversation).
 */
export interface Surface {
  /**
   * A RESERVED_PLACES word (any other draws the launcher), or null for the selected conversation.
   */
  readonly place: Ref<string | null>
  /** The conversation the surface is about, whether or not it is the thing being drawn. */
  readonly activeId: Ref<string | null>
  readonly active: ComputedRef<SessionSnapshot | null>
  readonly surface: ComputedRef<SurfaceName>
  /** Take this before an await and pass it to showConversation after it. */
  view(): View
  /**
   * Does nothing if place or activeId changed since `asked` was taken, so a slow open cannot
   * replace where the reader went. activeId is compared too: switching conversations leaves
   * place null.
   */
  showConversation(sessionId: string, asked: View): void
}

/** One value because place: null does not say which conversation. */
interface View {
  readonly place: string | null
  readonly activeId: string | null
}

/** The launcher, as a place rather than as an absence. */
export const LAUNCHER = 'new'

type SurfaceName =
  | 'waiting'
  | 'scheduled'
  /**
   * `away` is limited to a recent-activity time window and `waiting` is not, so they stay
   * separate.
   */
  | 'away'
  | 'sessions'
  | 'reading'
  | 'settings'
  | 'team'
  | 'conversation'
  | 'launcher'

/** Written out, not derived from SURFACE_OF_PLACE, because it is that table's key constraint. */
export const RESERVED_PLACES = [
  'waiting',
  'scheduled',
  'away',
  'new',
  'sessions',
  'reading',
  'tools',
  'team',
  'providers',
  'settings',
] as const

type ReservedPlace = (typeof RESERVED_PLACES)[number]

/** The satisfies clause makes a word added to RESERVED_PLACES fail to compile until mapped here. */
const SURFACE_OF_PLACE = {
  waiting: 'waiting',
  scheduled: 'scheduled',
  away: 'away',
  new: 'launcher',
  sessions: 'sessions',
  reading: 'reading',
  tools: 'settings',
  team: 'team',
  providers: 'settings',
  settings: 'settings',
} as const satisfies Readonly<Record<ReservedPlace, SurfaceName>>

/**
 * Never read at runtime: with SURFACE_OF_PLACE, the Exclude makes every SurfaceName either
 * mapped from a word or listed here, or the build fails.
 */
export const SURFACE_WITHOUT_A_WORD = {
  conversation: '`place: null`, with a selected record whose `meta` has arrived',
} as const satisfies Readonly<
  Record<Exclude<SurfaceName, (typeof SURFACE_OF_PLACE)[ReservedPlace]>, string>
>

export function useSurface(store: Pick<SessionStore, 'live' | 'get'>): Surface {
  const place = ref<string | null>(null)
  const activeId = ref<string | null>(null)
  const active = computed(() => (activeId.value ? store.get(activeId.value) : null))

  /**
   * Keeps the selected conversation while store.get still returns its record, even after it
   * ends. Elects the newest only while place is null; finding none sets place to the launcher.
   */
  watch(
    store.live,
    (live) => {
      if (activeId.value && store.get(activeId.value)) return
      if (place.value !== null) return
      activeId.value = live.at(-1)?.sessionId ?? null
      if (activeId.value === null) place.value = LAUNCHER
    },
    { immediate: true },
  )

  const surface = computed<SurfaceName>(() => {
    const named = place.value === null ? undefined : SURFACE_OF_PLACE[place.value as ReservedPlace]
    if (named !== undefined) return named
    if (place.value === null && active.value?.meta) return 'conversation'
    return 'launcher'
  })

  return {
    place,
    activeId,
    active,
    surface,
    view: () => ({ place: place.value, activeId: activeId.value }),
    showConversation(sessionId, asked) {
      if (place.value !== asked.place || activeId.value !== asked.activeId) return
      activeId.value = sessionId
      place.value = null
    },
  }
}
