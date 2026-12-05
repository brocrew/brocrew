import { onMounted, shallowRef, watch, type Ref } from 'vue'
import type { SessionStore } from '../lib/session-store-contract'
import type { ScreenFacts } from './useWhoCalledWhom'
import { screenFacts, useWhoCalledWhom } from './useWhoCalledWhom'

type AtWork = Pick<SessionStore, 'whatIsBeingDone'>

/** Whether the usage panel is open, so the screen's glance reads for it on every page. */
export const usagePanelOpen = shallowRef(false)

/** The one read of what each conversation is doing, whose every answer the usage panel shares. */
export function sharedAtWork(store: AtWork, facts: ScreenFacts) {
  return async () => {
    const answer = await store.whatIsBeingDone()
    // A refused read keeps the last answer, and so does one older than it.
    const held = useWhoCalledWhom().atWork.value
    if (answer !== null && (held === null || answer.readAt >= held.readAt))
      facts.update({ atWork: answer })
    return answer
  }
}

/** What the usage panel in the title bar needs of the screen under it. */
export function useUsageDoors(screen: {
  readonly store: AtWork
  readonly surface: Readonly<Ref<string>>
  readonly activeId: Readonly<Ref<string | null>>
  readonly openConnections: () => void
}): void {
  const facts = screenFacts()
  const read = sharedAtWork(screen.store, facts)
  onMounted(() => {
    facts.update({
      readAtWork: () => void read(),
      openConnections: screen.openConnections,
    })
    watch(
      [screen.surface, screen.activeId],
      ([surface, id]) =>
        facts.update({ shownConversation: surface === 'conversation' ? id : null }),
      { immediate: true },
    )
  })
}
