import type { Provider } from '@brobot2/shared'
import type { ConversationIdentity } from '../../../shared/conversation-title'
import type { AgentIdentities } from '../../../shared/runtime-ipc'
import type { PaletteOpenRow } from './command-palette'
import type { AgentFacets, Standing } from './agent-state'
import { theAgentCalled } from '../../../shared/piece-called'
import { standingOf } from './agent-state'
import { facetsOfConversation, wordOfConversation } from './who-is-idle'
import { railSectionOf, type RailSectionKey } from './rail-sections'
import type { ProviderLimitDisplay } from './provider-limit-status'
import { agoWords } from './clock'
import {
  conversationTitle,
  conversationTitleWithoutLabel,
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

/** Listed row facts shared by the group, the phone and their view builder. */
export interface RailRow extends PaletteOpenRow {
  readonly section: RailSectionKey
  readonly agentLabel?: string
  readonly brobot: boolean
  readonly initialIdentity?: ConversationIdentity
  readonly activityAt?: number
  readonly worker?: ListedConversation['worker']
  readonly facets: AgentFacets
  /** The state word with each conversation it names called by its agent alone, when that differs. */
  readonly shortWord?: string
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

type TitledRow = Pick<RailSectionRow, 'label' | 'named'> & { readonly brobot?: boolean }

export function conversationRowTitle(
  row: TitledRow,
  identity: ConversationIdentity | null | undefined,
): string {
  if (row.brobot) {
    const title = identity?.profileFallback ? null : (identity?.title ?? row.named?.title)
    return [identity?.address ?? row.label, title?.trim()].filter(Boolean).join(' · ')
  }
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
    workByHolder: ReturnType<typeof workByConversation>
    providerLabel: (provider: Provider) => string
    form?: 'agent' | 'phone'
  },
): ConversationRowView {
  if (context.form === 'agent') {
    const label = row.agentLabel ?? row.label
    return {
      id: row.sessionId,
      facets: row.facets,
      plateLabel: label,
      head: 'plain',
      title: context.identity ? conversationRowTitle(row, context.identity) : label,
      status: {
        word: row.shortWord ?? row.word,
        ...(row.shortWord === undefined ? {} : { whole: row.word }),
      },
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

  // Who it runs as, without the work's label that a worker's own label carries beside its name.
  const whoItRunsAs = (row: RailSectionRow): string =>
    row.worker
      ? workerLabel(
          agents?.identities.some((one) => one.id === row.worker?.identity)
            ? workerName(row.worker, agents.identities)
            : (row.agentLabel ?? row.label),
          row.worker,
        )
      : profileName(row)
  const worker = !!row.worker
  const workerTop = worker && !identity
  const view: ConversationRowView = {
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
  if (context.form !== 'phone') return view
  // A narrow list says each state in its short words, and keeps the whole of them for a reader.
  const short = row.shortWord ?? row.word
  const said = {
    word: short && row.worker && !row.brobot ? workerState(short, row.named) : (short ?? null),
    ...(row.shortWord === undefined ? {} : { whole: row.word }),
  }
  if (row.brobot) return { ...view, canonical: false, status: { ...view.status, ...said } }
  // Keep the canonical conversation title on narrow rows too; the work is only a fallback while
  // its identity has not been read.
  const name = whoItRunsAs(row)
  return {
    ...view,
    head: 'plain',
    canonical: false,
    title: identity ? view.title : conversationTitleWithoutLabel(name, row.named),
    titleHint: rowTitle(row),
    topWord: undefined,
    topWordHint: undefined,
    address: null,
    addressProvider: null,
    namedByYou: false,
    opening: row.opening,
    status: {
      ...view.status,
      profile: row.named?.title ? name : null,
      provider: row.provider as Provider | null,
      ...said,
      detail: row.detail ?? row.word,
    },
    pieces: [],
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
  const section = railSectionOf(host.identity)
  const purpose = onPurposeSaid(standing === 'idle', host.waitingOnPurpose)
  const word = limit?.short ?? purpose?.word ?? wordOfConversation(host, facets)
  const short = limit?.short ?? purpose?.word ?? wordOfConversation(host, facets, theAgentCalled)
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
    ...(short === word ? {} : { shortWord: short }),
    ...(limit ? { detail: limit.detail } : purpose ? { detail: purpose.detail } : {}),
    agentLabel: host.label,
    label: workerLabel(host.label, host.worker, host.named),
    named: host.named,
    // Its saved title came with the listing, so the rail need not read it.
    ...(host.called ? { initialIdentity: host.called } : {}),
    place: host.place,
    opening,
    elsewhere: host.inAnotherWindow,
  }
}
