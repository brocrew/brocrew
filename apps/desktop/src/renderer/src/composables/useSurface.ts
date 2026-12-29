import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'
import type { SessionSnapshot, SessionStore } from '../lib/session-store'
import { isWindowPlace, WINDOW_PLACES, type PlaceWord } from '../../../shared/window-places'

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

type SurfaceName = (typeof WINDOW_PLACES)[PlaceWord]['page'] | 'reading' | 'conversation'

/** `reading` is a saved conversation, called by its own title, so the list has no name for it. */
export const RESERVED_PLACES: readonly string[] = [...Object.keys(WINDOW_PLACES), 'reading']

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
    if (place.value === 'reading') return 'reading'
    return isWindowPlace(place.value) ? WINDOW_PLACES[place.value].page : 'launcher'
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
