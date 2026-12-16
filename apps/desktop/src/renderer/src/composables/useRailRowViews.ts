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
import type { workByConversation } from '../lib/working-together'
import type { RailSectionRow } from './useRailSections'

interface RailRowViewProps {
  agents?: AgentIdentities | null
  workspaceFolder?: AppInfo['workspace'] | null
  readIdentities?: (
    input: ConversationIdentityBatchInput,
  ) => Promise<readonly ConversationIdentity[]>
  identityRevision?: number
  /** The form every row is drawn in unless the caller asks for another: the phone's narrow list. */
  form?: 'phone'
}

/** How each rail row is drawn: its canonical identity, title, status line and the shared row's view. */
export function useRailRowViews(
  props: RailRowViewProps,
  sections: Readonly<Ref<readonly { open: boolean; rows: readonly RailSectionRow[] }[]>>,
  railMinute: Readonly<Ref<number>>,
  workByHolder: Readonly<Ref<ReturnType<typeof workByConversation>>>,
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
    return identities.value.get(row.sessionId) ?? row.initialIdentity
  }

  const rowTitle = (row: RailSectionRow): string => conversationRowTitle(row, identityOf(row))
  const railView = (
    row: RailSectionRow,
    form: 'agent' | 'phone' | undefined = props.form,
  ): ConversationRowView =>
    conversationRowView(row, {
      identity: identityOf(row),
      form,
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

  /** A listed conversation's saved identity, once the rail has read it. */
  const savedIdentityOf = (sessionId: string) => identities.value.get(sessionId)

  return { identityOf, savedIdentityOf, rowTitle, railView, railCy }
}
