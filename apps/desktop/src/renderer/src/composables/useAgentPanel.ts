import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'

import type { CreatedSession } from '../../../shared/runtime-ipc'
import { agentRun, type AgentRun } from '../lib/agent-panel'

/** What the agent panel's card runs on, and its two popups. */
export interface AgentPanelActs {
  readonly run: ComputedRef<AgentRun>
  readonly tasksDialogOpen: Ref<boolean>
  /** ⚑ the Context popup, opened from the context figure. */
  readonly contextDialogOpen: Ref<boolean>
  /** Open one of the panel's popups. The card calls these rather than writing its prop's refs. */
  openTasks(): void
  openContext(): void
}

export function useAgentPanel(sources: {
  readonly conversation: () => string | null
  readonly session: () => CreatedSession | null
}): AgentPanelActs {
  const tasksDialogOpen = ref(false)
  const contextDialogOpen = ref(false)
  // The panel is reused when the selection moves, so what belongs to one conversation is cleared.
  watch(sources.conversation, () => {
    tasksDialogOpen.value = false
    contextDialogOpen.value = false
  })

  return {
    run: computed(() => agentRun(sources.session())),
    tasksDialogOpen,
    contextDialogOpen,
    openTasks: () => {
      tasksDialogOpen.value = true
    },
    openContext: () => {
      contextDialogOpen.value = true
    },
  }
}
