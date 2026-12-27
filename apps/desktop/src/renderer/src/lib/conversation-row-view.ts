import type { Provider } from '@brobot2/shared'
import type { ConversationIdentity } from '../../../shared/conversation-title'
import type { AgentIdentities } from '../../../shared/runtime-ipc'
import type { PaletteOpenRow } from './command-palette'
import type { AgentFacets, Standing } from './agent-state'
import { standingOf } from './agent-state'
import { facetsOfConversation, wordOfConversation } from './who-is-idle'
import { addressOf, railSectionOf, type RailSectionKey } from './rail-sections'
import type { ProviderLimitDisplay } from './provider-limit-status'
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

/** Listed row facts shared by the group, the phone and their view builder. */
export interface RailRow extends PaletteOpenRow {
  readonly section: RailSectionKey
  readonly brobot: boolean
  readonly initialIdentity?: ConversationIdentity
  readonly activityAt?: number
  readonly worker?: ListedConversation['worker']
  readonly facets: AgentFacets
  readonly detail?: string
  readonly standing: Standing
  /** Another window has it open — said on the row, because a message from here is refused. */
  readonly elsewhere: boolean
}

export type RailSectionRow = Omit<
  RailRow,
  'facets' | 'standing' | 'initialIdentity' | 'section'
> & {
  readonly facets: RailRow['facets'] | null
  readonly standing?: RailRow['standing']
  /** A provider-only row has no recorded identity to look up. */
  readonly initialIdentity?: RailRow['initialIdentity'] | null
}

type TitledRow = Pick<RailSectionRow, 'label' | 'named'> & {
  readonly brobot?: boolean
  readonly section?: RailSectionKey
}

/** A conversation by its address and its title: "W1 · Bakery website". */
export function addressedTitle(
  row: Pick<TitledRow, 'label' | 'named'>,
  identity: ConversationIdentity | null | undefined,
): string {
  const title = identity?.profileFallback ? null : (identity?.title ?? row.named?.title)
  return [identity?.address ?? row.label, title?.trim()].filter(Boolean).join(' · ')
}

export function conversationRowTitle(
  row: TitledRow,
  identity: ConversationIdentity | null | undefined,
): string {
  if (row.brobot) return addressedTitle(row, identity)
  // A row of the BroBot section the listing has not named yet: its fallback title is the profile's
  // name, which the listed row does not draw, so this one says its address as the listed row does.
  if (identity?.profileFallback && row.section === 'brobot') return identity.address
  return identity?.title ?? conversationTitle(row.label, row.named)
}

/**
 * A conversation's saved title as the rail draws it, once the screen's one title read has it; until
 * then, the work that names it.
 */
export function savedTitleOr(
  row: TitledRow,
  identity: ConversationIdentity | null | undefined,
): string {
  return identity ? conversationRowTitle(row, identity) : conversationTitle(row.label, row.named)
}

export function conversationRowView(
  row: RailSectionRow,
  context: {
    identity: ConversationIdentity | null | undefined
    agents: AgentIdentities | null | undefined
    minute: number
    providerLabel: (provider: Provider) => string
  },
): ConversationRowView {
  const { identity, agents, minute, providerLabel } = context
  const rowTitle = conversationRowTitle(row, identity)
  const known =
    row.worker && agents?.identities.some((one) => one.id === row.worker?.identity)
      ? workerName(row.worker, agents.identities)
      : null
  const worker = !!row.worker
  const profile = !row.brobot && (identity || (row.named && !worker)) ? (known ?? row.label) : null
  const workerTop = worker && !identity
  const word = worker && !row.brobot ? workerState(row.word, row.named) : row.word
  return {
    id: row.sessionId,
    facets: row.facets,
    plateLabel: row.label,
    head: row.brobot ? 'brobot' : workerTop ? 'worker' : 'plain',
    canonical: !!identity,
    title: workerTop ? row.label : rowTitle,
    titleHint: workerTop ? [row.label, row.named?.title].filter(Boolean).join(' · ') : rowTitle,
    topWord: workerTop ? workerState(row.word, row.named) : undefined,
    topWordHint: workerTop ? (row.detail ?? workerState(row.word, row.named)) : undefined,
    status: {
      profile,
      provider: row.brobot || !identity ? (row.provider as Provider | null) : null,
      server: row.brobot || !identity ? row.server : null,
      word: row.brobot || !worker || identity ? word || null : null,
      detail: row.detail,
      standing: row.standing,
      needing: row.facets?.needing,
      activityAt: row.brobot ? undefined : row.activityAt,
      elsewhere: row.elsewhere ? OPEN_IN_ANOTHER_WINDOW : null,
      place: row.place,
      hint: [
        !row.brobot && row.named ? row.label : profile,
        row.provider ? providerLabel(row.provider as Provider) : null,
        row.server,
        row.detail ?? word,
        !row.brobot && row.activityAt !== undefined ? agoWords(row.activityAt, minute) : null,
        row.elsewhere ? OPEN_IN_ANOTHER_WINDOW : null,
        row.place,
      ]
        .filter(Boolean)
        .join(' · '),
    },
    address: !row.brobot && identity ? identity.address : null,
    addressProvider: !row.brobot && identity ? (row.provider as Provider | null) : null,
    addressServer: !row.brobot && identity ? row.server : null,
    namedByYou: !row.brobot && identity?.author?.kind === 'person',
    pieces: worker && !row.brobot ? workerSubtitles(row.named) : [],
    opening: !row.brobot && !identity ? row.opening : null,
  }
}

/** The host's listed facts, before the shared group and row choose their presentation. */
export function listedConversationRow(
  host: ListedConversation,
  opening: string | null,
  limit: ProviderLimitDisplay | null,
): RailRow {
  const facets = facetsOfConversation(host)
  const standing = standingOf(facets)
  const section = railSectionOf(host.identity, addressOf(host))
  const purpose = onPurposeSaid(standing === 'idle', host.waitingOnPurpose)
  const word = limit?.short ?? purpose?.word ?? wordOfConversation(host, facets)
  return {
    ...(host.worker ? { worker: host.worker } : {}),
    sessionId: host.sessionId,
    section,
    brobot: section === 'brobot',
    activityAt: host.updatedAt,
    provider: host.provider,
    facets,
    standing,
    word,
    ...(limit ? { detail: limit.detail } : purpose ? { detail: purpose.detail } : {}),
    label: workerLabel(host.label, host.worker, host.named),
    named: host.named,
    // Its saved title came with the listing, so the rail need not read it.
    ...(host.called ? { initialIdentity: host.called } : {}),
    place: host.place,
    opening,
    elsewhere: host.inAnotherWindow,
    ...(host.server === undefined ? {} : { server: host.server }),
  }
}
