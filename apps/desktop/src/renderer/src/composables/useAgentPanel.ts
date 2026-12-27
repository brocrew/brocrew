import type { AgentState as OneState } from '../../../shared/agent-state-contracts'
import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'

import type { WorkThatNamesIt } from '../../../shared/piece-called'
import type {
  AgentIdentity,
  CreatedSession,
  RevealResult,
  SessionPathTarget,
} from '../../../shared/runtime-ipc'
import type { AgentFacets } from '../lib/agent-state'
import { agentPanel, type AgentPanel } from '../lib/agent-panel'
import type { TranscriptState } from '../lib/transcript'
import type { CastReading } from '../lib/working-together'
import { useMinuteClock } from './useMinuteClock'

/**
 * 🔴 **The agent panel's facts and acts** — see {@link agentPanel} for the facts and their contract.
 *
 * ⚑ It reads only what the right panel is already handed, plus the window's own cast channel (the
 * forest, the rail's rows, the memory listing). ⛔ It adds no read and no timer of its own (F071).
 */
export interface AgentPanelSources {
  readonly conversation: () => string | null
  readonly session: () => CreatedSession | null
  readonly state: () => TranscriptState
  readonly who: () => string
  readonly profile: () => string | null
  readonly facets: () => AgentFacets
  readonly agentState: () => OneState | null
  readonly named: () => WorkThatNamesIt | null
  readonly cast: () => CastReading | null
  readonly identities: () => readonly AgentIdentity[] | null
  /** The screen's door to show a path in Finder — absent, Open folder is not offered. */
  readonly revealPath?: (target: SessionPathTarget) => Promise<RevealResult>
  /** Select another agent (a sub agent's card) — the right panel's own `openConversation`. */
  readonly openConversation?: (conversation: string) => void
}

export interface AgentPanelActs {
  /** The panel's facts, folded again whenever a source moves. */
  readonly panel: ComputedRef<AgentPanel>
  /** Whether the current task's brief is shown whole ("Show more"). */
  readonly briefOpen: Ref<boolean>
  readonly tasksDialogOpen: Ref<boolean>
  /** ⚑ the Context popup, opened from the context figure. */
  readonly contextDialogOpen: Ref<boolean>
  openConversation(conversation: string): void
  /** Open one of the panel's popups. The card calls these rather than writing its prop's refs. */
  openTasks(): void
  openContext(): void
  showLatest(): void
}

export function useAgentPanel(sources: AgentPanelSources): AgentPanelActs {
  const minute = useMinuteClock()
  const briefOpen = ref(false)
  const tasksDialogOpen = ref(false)
  const contextDialogOpen = ref(false)
  // The panel is reused when the selection moves, so what belongs to one conversation is cleared.
  watch(sources.conversation, () => {
    briefOpen.value = false
    tasksDialogOpen.value = false
    contextDialogOpen.value = false
  })

  const panel = computed(() =>
    agentPanel({
      conversation: sources.conversation(),
      session: sources.session(),
      state: sources.state(),
      who: sources.who(),
      profile: sources.profile(),
      facets: sources.facets(),
      agentState: sources.agentState(),
      named: sources.named(),
      cast: sources.cast(),
      identities: sources.identities(),
      forest: cast.forest.value,
      railSays: cast.railSays.value,
      processMemory: cast.processMemory.value,
      memoryUnmeasured: cast.memoryUnmeasured.value,
      now: minute.value,
    }),
  )

  return {
    panel,
    briefOpen,
    tasksDialogOpen,
    contextDialogOpen,
    openConversation: (conversation) => sources.openConversation?.(conversation),
    openTasks: () => {
      tasksDialogOpen.value = true
    },
    openContext: () => {
      contextDialogOpen.value = true
    },
    showLatest: () => {
      const latest = panel.value.latest
      if (latest !== null) sources.navigate?.(latest.itemId)
    },
  }
}
