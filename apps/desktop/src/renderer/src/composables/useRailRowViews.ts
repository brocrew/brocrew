import { computed, type Ref } from 'vue'
import type { AppInfo, Provider } from '@brobot2/shared'
import type {
  ConversationIdentity,
  ConversationIdentityBatchInput,
} from '../../../shared/conversation-title'
import type { AgentIdentities } from '../../../shared/runtime-ipc'
import { useConversationIdentities } from './useConversationIdentities'
import { conversationRowTitle, conversationRowView } from '../lib/conversation-row-view'
import { keptIfSame } from '../lib/kept-if-same'
import type { ConversationRowCy, ConversationRowView } from '../lib/conversation-row'
import type { RailSectionRow } from './useRailSections'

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
    // A held row can gain a listed identity after the fallback was read.
    if (row.initialIdentity !== undefined) return row.initialIdentity
    return identities.value.get(row.sessionId)
  }

  const rowTitle = (row: RailSectionRow): string => conversationRowTitle(row, identityOf(row))
  /**
   * 1516 · The same view object while the row draws the same, so a rail row whose view did not change
   * is not drawn again: Vue compares a row's props by identity.
   */
  const views = new Map<string, ConversationRowView>()
  const railView = (row: RailSectionRow): ConversationRowView => {
    const view = conversationRowView(row, {
      identity: identityOf(row),
      agents: props.agents,
      minute: railMinute.value,
      providerLabel,
    })
    const kept = keptIfSame(views.get(row.sessionId), view)
    views.set(row.sessionId, kept)
    return kept
  }

  const hooks = new Map<string, ConversationRowCy>()
  function railCy(row: RailSectionRow): ConversationRowCy {
    const kept = keptIfSame(hooks.get(row.sessionId), railCyOf(row))
    hooks.set(row.sessionId, kept)
    return kept
  }

  function railCyOf(row: RailSectionRow): ConversationRowCy {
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
