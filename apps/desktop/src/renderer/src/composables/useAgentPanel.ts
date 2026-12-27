import type { AgentState as OneState } from '../../../shared/agent-state-contracts'
import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'

import type { WorkThatNamesIt } from '../../../shared/piece-called'
import type { AgentIdentity, CreatedSession, KeptFile } from '../../../shared/runtime-ipc'
import type { AgentFacets } from '../lib/agent-state'
import { agentPanel, type AgentPanel } from '../lib/agent-panel'
import type { TranscriptState } from '../lib/transcript'
import type { CastReading } from '../lib/working-together'
import { useMinuteClock } from './useMinuteClock'
import { useWhoCalledWhom } from './useWhoCalledWhom'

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
  readonly files: () => readonly KeptFile[] | null
  /** Select another agent (a sub agent's card) — the right panel's own `openConversation`. */
  readonly openConversation?: (conversation: string) => void
  /** Open a kept file — the right panel's own `openDocument`. */
  readonly openDocument?: (resourceId: string) => void
}

export interface AgentPanelActs {
  /** The panel's facts, folded again whenever a source moves. */
  readonly panel: ComputedRef<AgentPanel>
  /** The files filter's text. */
  readonly fileFilter: Ref<string>
  /** Whether the current task's brief is shown whole ("Show more"). */
  readonly briefOpen: Ref<boolean>
  readonly tasksDialogOpen: Ref<boolean>
  readonly filesDialogOpen: Ref<boolean>
  /** ⚑ the Context popup, opened from the context figure. */
  readonly contextDialogOpen: Ref<boolean>
  openConversation(conversation: string): void
  openFile(resourceId: string): void
  /** Open one of the panel's popups. The card calls these rather than writing its prop's refs. */
  openTasks(): void
  openFiles(): void
  openContext(): void
  /** Set the files filter's text. */
  filterFiles(text: string): void
}

const FILE_TILES = 4

export function useAgentPanel(sources: AgentPanelSources): AgentPanelActs {
  const cast = useWhoCalledWhom()
  const minute = useMinuteClock()
  const fileFilter = ref('')
  const briefOpen = ref(false)
  const tasksDialogOpen = ref(false)
  const filesDialogOpen = ref(false)
  const contextDialogOpen = ref(false)
  // The panel is reused when the selection moves, so what belongs to one conversation is cleared.
  watch(sources.conversation, () => {
    fileFilter.value = ''
    briefOpen.value = false
    tasksDialogOpen.value = false
    filesDialogOpen.value = false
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
      files: sources.files(),
      fileFilter: fileFilter.value,
      fileTiles: FILE_TILES,
      now: minute.value,
    }),
  )

  return {
    panel,
    fileFilter,
    briefOpen,
    tasksDialogOpen,
    filesDialogOpen,
    contextDialogOpen,
    openConversation: (conversation) => sources.openConversation?.(conversation),
    openFile: (resourceId) => sources.openDocument?.(resourceId),
    openTasks: () => {
      tasksDialogOpen.value = true
    },
    openFiles: () => {
      filesDialogOpen.value = true
    },
    openContext: () => {
      contextDialogOpen.value = true
    },
    filterFiles: (text) => {
      fileFilter.value = text
    },
  }
}
