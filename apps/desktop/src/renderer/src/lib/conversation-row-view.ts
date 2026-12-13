import type { Provider } from '@brobot2/shared'
import type { ConversationIdentity } from '../../../shared/conversation-title'
import type { AgentIdentities } from '../../../shared/runtime-ipc'
import type { RailRow } from '../composables/useRailRows'
import { agentStateWords } from '../../../shared/agent-state'
import { facetsOfState, standingOf } from './agent-state'
import { railSectionOf } from './rail-sections'
import type { ProviderLimitDisplay } from './provider-limit-status'
import type { RailSectionRow } from '../composables/useRailSections'
import { agoWords } from './clock'
import {
  conversationTitle,
  workerName,
  workerState,
  workerSubtitles,
  workerLabel,
  onPurposeSaid,
  type ListedConversation,
} from './conversation-list'
import type { ConversationRowView } from './conversation-row'
import { OPEN_IN_ANOTHER_WINDOW } from './taking-over'
import type { workByConversation } from './working-together'

export function conversationRowTitle(
  row: RailSectionRow,
  identity: ConversationIdentity | null | undefined,
): string {
  if (row.brobot) {
    const title = identity?.profileFallback ? null : (identity?.title ?? row.named?.title)
    return [identity?.address ?? row.sessionId, title?.trim()].filter(Boolean).join(' · ')
  }
  return identity?.title ?? conversationTitle(row.label, row.named)
}

export function conversationRowView(
  row: RailSectionRow,
  context: {
    identity: ConversationIdentity | null | undefined
    agents: AgentIdentities | null | undefined
    minute: number
    workByHolder: ReturnType<typeof workByConversation>
    providerLabel: (provider: Provider) => string
    form?: 'agent'
  },
): ConversationRowView {
  if (context.form === 'agent') {
    const label = row.agentLabel ?? row.label
    return {
      id: row.sessionId,
      facets: row.facets,
      plateLabel: label,
      head: 'plain',
      title: label,
      status: { word: row.named?.title ?? row.named?.label ?? null },
    }
  }
  const { identity, agents, minute, workByHolder, providerLabel } = context
  const rowTitle = (row: RailSectionRow) => conversationRowTitle(row, identity)
  function profileName(row: RailSectionRow): string {
    return row.worker && agents?.identities.some((one) => one.id === row.worker?.identity)
      ? workerName(row.worker, agents.identities)
      : row.label
  }

  function statusLine(row: RailSectionRow, detailed = false): string {
    return [
      !row.brobot && row.named ? row.label : null,
      row.provider ? providerLabel(row.provider as Provider) : null,
      detailed ? (row.detail ?? row.word) : row.word,
      !row.brobot && row.activityAt !== undefined ? agoWords(row.activityAt, minute) : null,
      row.elsewhere ? OPEN_IN_ANOTHER_WINDOW : null,
      row.place,
    ]
      .filter(Boolean)
      .join(' · ')
  }

  const worker = !!row.worker
  const workerTop = worker && !identity
  return {
    id: row.sessionId,
    facets: row.facets,
    plateLabel: row.label,
    head: row.brobot ? 'brobot' : workerTop ? 'worker' : 'plain',
    canonical: !!identity,
    title: workerTop ? row.label : rowTitle(row),
    titleHint: workerTop
      ? [row.label, row.named?.title].filter(Boolean).join(' · ')
      : rowTitle(row),
    topWord: workerTop ? workerState(row.word, row.named) : undefined,
    topWordHint: workerTop ? (row.detail ?? workerState(row.word, row.named)) : undefined,
    status: {
      profile: !row.brobot && (identity || (row.named && !worker)) ? profileName(row) : null,
      provider: row.brobot || !identity ? (row.provider as Provider | null) : null,
      word:
        row.word && (row.brobot || !worker || identity)
          ? worker && !row.brobot
            ? workerState(row.word, row.named)
            : row.word
          : null,
      detail: row.detail,
      standing: row.standing,
      needing: row.facets?.needing,
      activityAt: row.brobot ? undefined : row.activityAt,
      elsewhere: row.elsewhere ? OPEN_IN_ANOTHER_WINDOW : null,
      place: row.place,
      hint: statusLine(row, true),
    },
    address: !row.brobot && identity ? identity.address : null,
    addressProvider: !row.brobot && identity ? (row.provider as Provider | null) : null,
    namedByYou: !row.brobot && identity?.author?.kind === 'person',
    pieces:
      worker && !row.brobot
        ? workerSubtitles(row.sessionId, row.named, workByHolder.get(row.sessionId) ?? [])
        : [],
    opening: !row.brobot && !identity ? row.opening : null,
  }
}

/** The host's listed facts, before the shared group and row choose their presentation. */
export function listedConversationRow(
  host: ListedConversation,
  opening: string | null,
  limit: ProviderLimitDisplay | null,
): RailRow {
  const facets = facetsOfState(host.state)
  const section = railSectionOf(host.identity)
  const purpose = onPurposeSaid(host.state.is === 'idle', host.waitingOnPurpose)
  return {
    ...(host.worker ? { worker: host.worker } : {}),
    sessionId: host.sessionId,
    section,
    brobot: section === 'brobot',
    activityAt: host.updatedAt,
    provider: host.provider,
    facets,
    standing: standingOf(facets),
    word: limit?.short ?? purpose?.word ?? agentStateWords(host.state),
    ...(limit ? { detail: limit.detail } : purpose ? { detail: purpose.detail } : {}),
    agentLabel: host.label,
    label: workerLabel(host.label, host.worker, host.named),
    named: host.named,
    place: host.place,
    opening,
    elsewhere: host.inAnotherWindow,
  }
}
