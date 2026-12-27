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
  /** Goes to the New conversation page. Asked for again there, it counts as going there anew. */
  openLauncher(): void
  /** Take this before an await and pass it to showConversation after it. */
  view(): View
  /**
   * Does nothing if the reader went anywhere since `asked` was taken, so a slow open cannot
   * replace where they went. activeId is compared too: switching conversations leaves
   * place null.
   */
  showConversation(sessionId: string, asked: View): void
}

/** One value because place: null does not say which conversation. */
interface View {
  /** How often the New conversation page was asked for: place reads the same when asked for there. */
  readonly launchersOpened: number
  readonly place: string | null
  readonly activeId: string | null
}

/** The launcher, as a place rather than as an absence. */
export const LAUNCHER = 'new'

/** The surface each place word draws; any other word draws the launcher. */
const SURFACE_OF_PLACE = {
  waiting: 'waiting',
  scheduled: 'scheduled',
  // `away` is limited to a recent-activity time window and `waiting` is not, so they stay separate.
  away: 'away',
  new: 'launcher',
  sessions: 'sessions',
  files: 'files',
  reading: 'reading',
  // Tools and Providers are Settings tabs, reached by their own words too.
  tools: 'settings',
  team: 'team',
  providers: 'settings',
  settings: 'settings',
} as const

type ReservedPlace = keyof typeof SURFACE_OF_PLACE
type SurfaceName = (typeof SURFACE_OF_PLACE)[ReservedPlace] | 'conversation'

export const RESERVED_PLACES = Object.keys(SURFACE_OF_PLACE) as readonly ReservedPlace[]

export function useSurface(store: Pick<SessionStore, 'live' | 'get'>): Surface {
  const place = ref<string | null>(null)
  const activeId = ref<string | null>(null)
  let launchersOpened = 0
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
    if (place.value === null) return active.value?.meta ? 'conversation' : 'launcher'
    return SURFACE_OF_PLACE[place.value as ReservedPlace] ?? 'launcher'
  })

  const view = (): View => ({ place: place.value, activeId: activeId.value, launchersOpened })

  return {
    place,
    activeId,
    active,
    surface,
    view,
    openLauncher() {
      launchersOpened += 1
      place.value = LAUNCHER
    },
    showConversation(sessionId, asked) {
      const now = view()
      if (now.place !== asked.place || now.activeId !== asked.activeId) return
      if (now.launchersOpened !== asked.launchersOpened) return
      activeId.value = sessionId
      place.value = null
    },
  }
}
