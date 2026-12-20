import { computed, type Ref } from 'vue'
import type { AppInfo, Provider } from '@brobot2/shared'
import type {
  ConversationIdentity,
  ConversationIdentityBatchInput,
} from '../../../shared/conversation-title'
import type { AgentIdentities } from '../../../shared/runtime-ipc'
import { useConversationIdentities } from './useConversationIdentities'
import { conversationRowTitle, conversationRowView } from '../lib/conversation-row-view'
import type { ConversationRowCy, ConversationRowView } from '../lib/conversation-row'
import { workByConversation } from '../lib/working-together'
import type { RailSectionRow } from './useRailSections'
import { useWhoCalledWhom } from './useWhoCalledWhom'

interface RailRowViewProps {
  agents?: AgentIdentities | null
  workspaceFolder?: AppInfo['workspace'] | null
  readIdentities?: (
    input: ConversationIdentityBatchInput,
  ) => Promise<readonly ConversationIdentity[]>
  identityRevision?: number
}

/** How each rail row is drawn: its canonical identity, title, status line and the shared row's view. */
export function useRailRowViews(
  props: RailRowViewProps,
  sections: Readonly<Ref<readonly { open: boolean; rows: readonly RailSectionRow[] }[]>>,
  railMinute: Readonly<Ref<number>>,
  providerLabel: (provider: Provider) => string,
) {
  const cast = useWhoCalledWhom()
  // Index the forest once per reading, rather than walking it for every row on every render.
  const workByHolder = computed(() => workByConversation(cast.forest.value))
  const identityIds = computed((previous?: string[]) => {
    const visibleIds = sections.value
      .filter((section) => section.open)
      .flatMap((section) =>
        section.rows.filter((row) => row.initialIdentity === undefined).map((row) => row.sessionId),
      )
    const ids = [...new Set(visibleIds)].sort()
    return previous?.length === ids.length && previous.every((id, i) => id === ids[i])
      ? previous
      : ids
  })
  const identities = useConversationIdentities(
    identityIds,
    () => props.readIdentities,
    () => props.identityRevision,
    () => props.workspaceFolder?.path,
  )

  function identityOf(row: RailSectionRow): ConversationIdentity | null | undefined {
    return identities.value.get(row.sessionId) ?? row.initialIdentity
  }

  const rowTitle = (row: RailSectionRow): string => conversationRowTitle(row, identityOf(row))
  const railView = (row: RailSectionRow): ConversationRowView =>
    conversationRowView(row, {
      identity: identityOf(row),
      agents: props.agents,
      minute: railMinute.value,
      workByHolder: workByHolder.value,
      providerLabel,
    })

  function railCy(row: RailSectionRow): ConversationRowCy {
    return {
      title: row.brobot
        ? `rail-brobot-title-${row.sessionId}`
        : row.worker
          ? `rail-worker-name-${row.sessionId}`
          : undefined,
      topWord: `rail-state-word-${row.sessionId}`,
      word: `rail-state-word-${row.sessionId}`,
      profile: `rail-profile-${row.sessionId}`,
      place: `rail-place-${row.sessionId}`,
      address: `rail-address-${row.sessionId}`,
      opening: `session-opening-${row.sessionId}`,
    }
  }

  return { identityOf, rowTitle, railView, railCy }
}
