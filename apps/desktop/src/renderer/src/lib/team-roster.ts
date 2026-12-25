import type { AgentState } from '../../../shared/agent-state-contracts'
import type { WorkThatNamesIt } from '../../../shared/piece-called'
import type { WorkerBindingReading } from '../../../shared/worker-reading'
import { isTheDefaultProfile } from '../../../shared/profile-name'
import { agentName, type AgentIdentities, type AgentIdentity } from '../../../shared/runtime-ipc'
import {
  HOLDING_SAYS,
  NONE_STARTED,
  theProviderOfAnAgent,
  whatHoldsIt,
  type IdentityUse,
  type WhatHoldsAnIdentity,
} from '../../../shared/agent-roster'
import {
  byIdentity,
  whatAPlateCanDraw,
  type ConversationAtWork,
  type WhatIsBeingDone,
} from '../../../shared/what-is-being-done'
import { providerLimitDisplay } from './provider-limit-status'
import type { UsageProviderNames } from './usage-limit'
import { theWorkThatNamesItSaid } from '../../../shared/piece-called'
import {
  activityLine,
  facetsOfState,
  sessionFacets,
  standingOf,
  STANDING_LABEL,
  STANDING_TONE,
  type ActivityLine,
  type AgentFacets,
  type SessionFacetInput,
  type Standing,
} from './agent-state'
import { agoWords } from './clock'
import { onPurposeSaid, type ListedConversation } from './conversation-list'
import { facetsOfConversation, readsIdle, wordOfConversation } from './who-is-idle'
import { ACTIVITY_READ_EVERY_MS } from './recent-activity'
import { OPEN_IN_ANOTHER_WINDOW, OPEN_THE_CONVERSATION } from './taking-over'

/** The shared activity interval, not a hardcoded 30_000 ms. */
export const ROSTER_EVERY_MS = ACTIVITY_READ_EVERY_MS

export type TeamFilter = 'all' | 'never-run' | 'worked'

interface AtWorkNow {
  readonly conversation: string
  readonly doing: ActivityLine | null
  readonly standing: Standing
  readonly since: string
}

export type WhatTheyAreDoing =
  /**
   * ⚑ **Exactly one conversation is live and this app has a word for it** — so the card says the
   * word the rail and the conversation header both say about the same session.
   */
  | { readonly it: 'one-conversation'; readonly standing: Standing }
  /** Running is known even when the activity frame supplies no standing to show. */
  | { readonly it: 'in-a-conversation' }
  | { readonly it: 'more-than-one'; readonly count: number }
  | { readonly it: 'starting' }
  | { readonly it: 'never-run' }
  | { readonly it: 'not-right-now' }
  | { readonly it: 'not-read' }

/** Share {@link STANDING_LABEL} with the session header so the same status gets the same wording. */
export function doingSays(what: WhatTheyAreDoing): string {
  switch (what.it) {
    case 'one-conversation':
      return STANDING_LABEL[what.standing]
    case 'in-a-conversation':
      return 'In a conversation right now'
    case 'more-than-one':
      return `In ${String(what.count)} conversations right now`
    case 'starting':
      return 'Starting now'
    case 'never-run':
      return 'Never run'
    case 'not-right-now':
      return 'Not in a conversation right now'
    case 'not-read':
      return 'Not read yet'
  }
}

/** Use {@link STANDING_TONE} only for a known standing. Running alone does not imply activity. */
export function doingTone(what: WhatTheyAreDoing): string {
  return what.it === 'one-conversation' ? STANDING_TONE[what.standing] : ''
}

export interface TeamMemberView {
  readonly identity: AgentIdentity
  readonly use: IdentityUse
  readonly heading: string
  readonly neverRun: boolean
  readonly provider: string | null
  readonly canRemove: boolean
  readonly held: readonly WhatHoldsAnIdentity[]
  readonly heldSays: readonly string[]
  /** Use one running conversation’s facets. With several, draw the faceless plate and list each below. */
  readonly facets: AgentFacets
  readonly doing: WhatTheyAreDoing
  readonly atWork: readonly AtWorkNow[]
}

export interface TeamRosterView {
  readonly members: readonly TeamMemberView[]
  /** Count identities before applying the search and filter. */
  readonly total: number
  readonly homeFoldersWithoutIdentity: readonly string[]
  readonly asOf: string | null
}

export interface TeamRosterInput {
  readonly source: AgentIdentities | null
  readonly query: string
  readonly filter: TeamFilter
  readonly beingDone: WhatIsBeingDone | null
  /** The minute clock supplies the current time so the freshness label advances without interaction. */
  readonly now: number
  /**
   * The host's conversation list: its state says when a conversation needs the person.
   * Absent or null: the stream's status alone.
   */
  readonly listed?: readonly ListedConversation[] | null
}

export function teamRoster(input: TeamRosterInput): TeamRosterView | null {
  const { source, query, filter, beingDone, now } = input
  if (source === null) return null
  const needle = query.trim().toLocaleLowerCase()
  const bySlug = new Map(source.use.map((use) => [use.slug, use]))
  const atWork = beingDone === null ? null : byIdentity(beingDone)
  const stateOf = new Map((input.listed ?? []).map((row) => [row.sessionId, row.state]))
  const members = source.identities
    .map((identity): TeamMemberView => {
      const use = bySlug.get(identity.slug) ?? {
        slug: identity.slug,
        conversations: 0,
        thisAppMintsIt: false,
        isLaunching: false,
        isStarting: false,
        runsOn: theProviderOfAnAgent(identity.provider, NONE_STARTED),
      }
      const heldBy = whatHoldsIt(use)
      const running = atWork?.get(identity.slug) ?? []
      const rows = running.map((one) =>
        atWorkNow(one, beingDone?.readAt ?? one.since, stateOf.get(one.conversation)),
      )
      // plateFor reads its fallback plate off this arm, so face and sentence agree.
      const doing = whatTheyAreDoing(rows, use, atWork !== null)
      return {
        identity,
        use,
        heading: agentName(identity.slug, source.identities),
        neverRun: use.conversations === 0,
        provider: use.runsOn.provider,
        canRemove: heldBy.length === 0,
        held: heldBy,
        heldSays: heldBy.map((why) => HOLDING_SAYS[why]),
        facets: plateFor(running, doing, stateOf),
        doing,
        atWork: rows,
      }
    })
    .filter((member) => {
      if (filter === 'never-run' && !member.neverRun) return false
      if (filter === 'worked' && member.neverRun) return false
      if (needle.length === 0) return true
      return `${member.heading} ${member.identity.slug}`.toLocaleLowerCase().includes(needle)
    })
  return {
    members,
    total: source.identities.length,
    // The app makes its first agent's folder before that agent's first conversation.
    homeFoldersWithoutIdentity: source.foldersWithoutARow.filter(
      (folder) => !isTheDefaultProfile(folder),
    ),
    asOf: beingDone === null ? null : agoWords(beingDone.readAt, now),
  }
}

function atWorkNow(one: ConversationAtWork, readAt: number, state?: AgentState): AtWorkNow {
  const told = toldOf(one, state)
  return {
    conversation: one.conversation,
    doing: activityLine(told),
    standing: standingOf(sessionFacets(told)),
    // Measured against readAt so every row's age uses the same instant.
    since: agoWords(one.since, readAt),
  }
}

function toldOf(one: ConversationAtWork, state?: AgentState): SessionFacetInput {
  // whatAPlateCanDraw drops this status while nothing has arrived from the stream.
  const plate = whatAPlateCanDraw(one, one.status)
  if (state?.is === 'disconnected')
    return {
      phase: null,
      status: 'idle',
      activity: null,
      streaming: false,
      liveness: null,
      disconnected: true,
    }
  // The host's state adds what the stream cannot say. doing stays the stream's:
  // sessionDoing does not read held.doing.
  const held: Omit<AgentFacets, 'doing'> = state === undefined ? {} : facetsOfState(state)
  return {
    phase: null,
    status: plate.status,
    activity: plate.activity,
    streaming: plate.streaming,
    liveness: null,
    ...held,
  }
}

/** Without exactly one running conversation, only not-right-now shows idle. */
function plateFor(
  running: readonly ConversationAtWork[],
  doing: WhatTheyAreDoing,
  stateOf: ReadonlyMap<string, AgentState>,
): AgentFacets {
  const one = running.length === 1 ? running[0]! : null
  if (one !== null) return sessionFacets(toldOf(one, stateOf.get(one.conversation)))
  return { doing: doing.it === 'not-right-now' ? 'idle' : 'unknown' }
}

function whatTheyAreDoing(
  rows: readonly AtWorkNow[],
  use: IdentityUse,
  wasRead: boolean,
): WhatTheyAreDoing {
  if (rows.length === 1) {
    const standing = rows[0]!.standing
    return standing === 'unknown'
      ? { it: 'in-a-conversation' }
      : { it: 'one-conversation', standing }
  }
  if (rows.length > 1) return { it: 'more-than-one', count: rows.length }
  // Before the counts: a starting conversation may have no rows yet.
  // isLaunching also counts live slots.
  if (use.isStarting) return { it: 'starting' }
  if (use.conversations === 0) return { it: 'never-run' }
  // After never-run, the more specific fact.
  return wasRead ? { it: 'not-right-now' } : { it: 'not-read' }
}

/** What one row of an agent's list on its Team card says. */
export interface DirectoryRow {
  readonly conversation: string
  readonly title: string
  readonly word: string | null
  readonly detail: string | undefined
  readonly says: string | null
  readonly server?: string
  readonly hint: string
}

/** One of an agent's conversations on its Team card, from the rail's list, running or not. */
export interface TheirConversation {
  readonly namingPiece: WorkThatNamesIt | null
  readonly worker?: WorkerBindingReading
  readonly conversation: string
  readonly word: string
  readonly detail?: string
  readonly standing: Standing
  /** The title of the work that names it, or null; tells one agent's conversations apart. */
  readonly named: string | null
  readonly place: string | null
  /** held overrides inAnotherWindow: a conversation this window holds is not open elsewhere. */
  readonly says: string | null
  /** The server it runs on, by its connection's name; absent on this computer. */
  readonly server?: string
  readonly action: string
}

export function theirConversations(
  listed: readonly ListedConversation[] | null,
  identity: string,
  held: ReadonlySet<string>,
  names?: UsageProviderNames,
): readonly TheirConversation[] | null {
  if (listed === null) return null
  return listed
    .filter((row) => row.identity === identity)
    .map((row) => {
      const limit = providerLimitDisplay(row, row.state, Date.now(), names)
      const purpose = onPurposeSaid(readsIdle(row), row.waitingOnPurpose)
      const elsewhere = row.inAnotherWindow && !held.has(row.sessionId)
      return {
        ...(row.worker ? { worker: row.worker } : {}),
        conversation: row.sessionId,
        word: limit?.short ?? purpose?.word ?? wordOfConversation(row),
        ...(limit ? { detail: limit.detail } : purpose ? { detail: purpose.detail } : {}),
        standing: standingOf(facetsOfConversation(row)),
        named: row.named === null ? null : theWorkThatNamesItSaid(row.named),
        namingPiece: row.named,
        place: row.place,
        says: elsewhere ? OPEN_IN_ANOTHER_WINDOW : null,
        ...(row.server === undefined ? {} : { server: row.server }),
        action: OPEN_THE_CONVERSATION,
      }
    })
}
