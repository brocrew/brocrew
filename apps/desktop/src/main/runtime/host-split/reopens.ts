import { providerAuthPolicies } from '../../providers/index'
import type { ProviderAuthPolicy } from '@brobot2/runtime/provider-module'
import {
  SUPPORTED_PROVIDERS,
  ResumeError,
  type SessionAccount,
  type SessionRef,
} from '@brobot2/runtime'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { type Provider } from '@brobot2/shared'
import { PROVIDER_NAME, theMessagesOf, type SignInWait } from '../../../shared/runtime-ipc'
import { theDriveOfTheTurn, thePiecesTheTurnNames } from '../../../shared/piece-fold'
import type { HostedSession } from './hosted-session'
import type { TranscriptEvent } from '../../../shared/conversation-events'
import { unavailableOf } from '../session-unavailable'
import type { RecordedSession, SessionStore } from '../../db/session-store'
import { THE_ROWS_A_REFUSED_TURN_IS_READ_IN } from '../../../shared/refused-turn-window'

type WhatAReopenWaitsFor = 'its-turn' | 'a-person' | 'its-background-work' | 'its-planning'

export interface RefusedTurnContinuation {
  readonly text: string
  readonly ref: SessionRef
  readonly account?: string | null
  /** What the program called the account it was cut on: it doesn't go on where it names another. */
  readonly namedAccount?: SessionAccount | undefined
}

const REOPEN_LOOP_GUARD_MS = 10 * 60_000

const A_REOPEN_WAITS_FOR: Readonly<
  Record<SignInWait, { readonly reopens: string; readonly then?: string; readonly sooner?: string }>
> = {
  nothing: {
    reopens: 'This app is reopening it on the current one',
    then: ', and what is held for it goes in as it starts',
  },
  'a-person-to-reopen-it': {
    reopens: `This app reopened it on the current one moments ago, and it read as moved on again before it ever read as current, so this app does not reopen it again within ${String(REOPEN_LOOP_GUARD_MS / 60_000)} minutes of that reopen; until then, what is held for it waits for a person to reopen it`,
  },
  'its-turn': {
    reopens: 'This app reopens it on the current one once its turn ends',
    then: ', and what is held for it goes in then',
    sooner: 'A person can stop that turn and reopen it sooner.',
  },
  'a-person': {
    reopens:
      'This app reopens it on the current one once the question or permission it is waiting on is answered',
    then: ', and what is held for it goes in then',
  },
  'its-background-work': {
    reopens:
      'This app reopens it on the current one once the work it runs in the background has finished, since a reopen would stop that work',
    then: '; what is held for it goes in then',
    sooner: 'A person can reopen it sooner, or an agent can with interrupt_agent.',
  },
  'its-planning': {
    reopens:
      'This app reopens it on the current one once a person ends its planning, since a reopen would end that',
    then: '; what is held for it goes in then',
    sooner: 'A person can reopen it sooner.',
  },
}

const theSignInChanged = (provider: Provider): string =>
  `Its ${PROVIDER_NAME[provider]} sign-in changed after it started.`

const A_TURN_THAT_DID_NOTHING_HOLDS: ReadonlySet<TranscriptEvent['type']> = new Set([
  'pending_compaction',
  'titled',
  'work_given',
  'status',
  'error',
  'turn',
  'provider_usage',
  'provider_limit_clear',
  'context_reading',
  'provider_commands',
  'tool_inventory',
  'session',
])

/** `error`: a program can warn about its settings as it starts, and says so each time. */
const WHAT_A_REOPEN_ADDS: ReadonlySet<TranscriptEvent['type']> = new Set([
  'status',
  'error',
  'provider_usage',
  'provider_limit_clear',
  'context_reading',
  'provider_commands',
  'tool_inventory',
  'session',
  'reopened',
  'launched',
  'work_recovery',
  'pending_compaction',
])

/** A note check that found no notes, which every ending of a turn records: nothing happened. */
function aNoteCheckThatFoundNothing(event: TranscriptEvent): boolean {
  return event.type === 'memory_note' && event.notes.length === 0
}

function compactionClearsContext(event: TranscriptEvent): boolean {
  return (
    event.type === 'compaction' && event.after === undefined && event.parentToolCallId === undefined
  )
}

/** Unrecognized protocol origins never supply housekeeping evidence. */
function authPolicyForNotice(event: TranscriptEvent): ProviderAuthPolicy | undefined {
  if (event.type !== 'unknown') return undefined
  const provider = SUPPORTED_PROVIDERS.find((one) => one === event.provider)
  return provider === undefined ? undefined : providerAuthPolicies[provider]
}

/** The provider may echo the input, but no output, tool progress or other echo proves no effects. */
function aRefusedGiveOnlyHeardHousekeeping(event: TranscriptEvent): boolean {
  return authPolicyForNotice(event)?.protocol.refusedGive(event) ?? false
}

/** An explicit, complete empty terminal level is startup state, not a job that ran or ended. */
function aGiveReopenOnlyHeardHousekeeping(event: TranscriptEvent): boolean {
  return SUPPORTED_PROVIDERS.some((provider) =>
    providerAuthPolicies[provider].protocol.reopenedGive(event),
  )
}

/** A retained input, never a second copy of its words. A piece restricts recovery to its first give. */
interface RefusedInputReference {
  readonly opened: number
  readonly drives: string | null
  readonly piece: string | null
}

function theProviderLostIt(error: unknown): boolean {
  let seen: unknown = error
  for (let depth = 0; depth < 8 && seen instanceof Error; depth += 1) {
    if (seen instanceof ResumeError && seen.noSuchSession) return true
    seen = (seen as { cause?: unknown }).cause
  }
  return false
}

function itCanNeverBeReopened(error: unknown): boolean {
  if (theProviderLostIt(error)) return true
  let seen: unknown = error
  for (let depth = 0; depth < 8 && seen instanceof Error; depth += 1) {
    if (unavailableOf(seen) === 'never-started') return true
    seen = (seen as { cause?: unknown }).cause
  }
  return false
}

function whyNoSettingForItsNextStart(
  row: RecordedSession,
  replacedBy: ReadonlyMap<string, string>,
  canFirstStart: boolean,
): string | null {
  if (replacedBy.has(row.sessionId)) {
    return 'Its messages go to the conversation continuing its job, so settings changed here would not reach it. Change the settings there.'
  }
  if (!canFirstStart && row.unresumableReason !== null) {
    return 'no message continues this conversation, so a setting changed here would not reach it'
  }
  return null
}

/** What an archive or a delete is stopping a conversation for: all of it, or its transcript. */
type SetAsideFor = 'archive' | 'delete' | 'its-files'

/** What is being done to a conversation set aside, as words that follow "This conversation". */
const SET_ASIDE_FOR: Readonly<Record<SetAsideFor, string>> = {
  archive: ' is being archived',
  delete: ' is being deleted',
  'its-files': '’s transcript is being deleted',
}

/** A start bringing a conversation back from the archive ({@link RuntimeHost.bringingBack}). */
interface BringingBack {
  /** The rest of its archived tree, which carries on once the start has succeeded. */
  readonly others: readonly string[]
  readonly archivedAt: ReadonlyMap<string, number>
  readonly saying: string
}

/**
 * Whether a task of this conversation's own that the turn names was closed or taken back. Words can
 * also name another conversation's task, or one this conversation has answered: those go on.
 */
export function itsTaskWasEnded(
  store: Pick<SessionStore, 'piecesOwnedBy'>,
  sessionId: string,
  named: readonly string[],
): boolean {
  return (
    named.length > 0 &&
    store
      .piecesOwnedBy(sessionId)
      .some(
        ({ piece, state }) =>
          named.includes(piece) && (state === 'closed' || state === 'withdrawn'),
      )
  )
}

export function whatACarryOnWouldAnswer(
  store: SessionStore,
  unrecorded: Pick<WeakSet<HostedSession>, 'has'>,
  life: HostedSession,
  onlyAGive = false,
): RefusedInputReference | null {
  if (unrecorded.has(life)) return null
  const sessionId = life.id
  try {
    const opened = store.newestOfType?.(sessionId, 'user_turn') ?? null
    if (opened === null || opened.event.type !== 'user_turn') return null
    // A presentation reader can discard unreadable subparts while retaining this key. Their
    // presence means the complete retained input cannot be proved to be a single give.
    if (onlyAGive && 'parts' in opened.event) return null
    const next = store.nextOrdinal(sessionId)
    if (life.ordinal > next) return null
    // A give must be read whole; how a longer turn ended is found in its last rows.
    const first = onlyAGive
      ? opened.ordinal + 1
      : Math.max(opened.ordinal + 1, next - THE_ROWS_A_REFUSED_TURN_IS_READ_IN)
    const expected = next - first
    if (expected < 1 || expected > THE_ROWS_A_REFUSED_TURN_IS_READ_IN) return null
    const since = store.eventsFrom(sessionId, first, THE_ROWS_A_REFUSED_TURN_IS_READ_IN)
    if (since.length !== expected || since.some((row, at) => row.ordinal !== first + at)) {
      return null
    }
    const ended = since.findIndex((row) => row.event.type === 'turn')
    const end = since[ended]?.event
    if (end?.type !== 'turn' || end.state !== 'failed' || end.loginRefused !== true) return null
    const parts = theMessagesOf(opened.event)
    const drives = theDriveOfTheTurn(parts)
    if (!onlyAGive) {
      // Told to look at what already happened first, so whatever the turn did does not matter.
      return since.slice(ended + 1).some((row) => row.event.type === 'turn') ||
        itsTaskWasEnded(store, sessionId, thePiecesTheTurnNames(parts))
        ? null
        : { opened: opened.ordinal, drives, piece: null }
    }
    if (
      since
        .slice(0, ended)
        .some(
          ({ event }) =>
            !A_TURN_THAT_DID_NOTHING_HOLDS.has(event.type) &&
            !aNoteCheckThatFoundNothing(event) &&
            !aRefusedGiveOnlyHeardHousekeeping(event),
        )
    ) {
      return null
    }
    if (
      since
        .slice(ended + 1)
        .some(
          ({ event }) =>
            !WHAT_A_REOPEN_ADDS.has(event.type) &&
            !aNoteCheckThatFoundNothing(event) &&
            !aGiveReopenOnlyHeardHousekeeping(event),
        )
    )
      return null
    // Only a give's first delivery qualifies after an account change. Notes, personal words,
    // mixed turns and replacement briefs must still be sent explicitly.
    const part = parts[0]
    if (parts.length !== 1 || part?.piece === undefined || part.relayedFrom === undefined) {
      return null
    }
    if (part.attribution !== 'app_authored' || drives !== part.piece) return null
    const work = store.workById(part.piece)
    const given = store.newestOfType?.(sessionId, 'work_given') ?? null
    if (
      work === null ||
      work.owner !== sessionId ||
      work.givenBy !== part.relayedFrom ||
      given?.event.type !== 'work_given' ||
      given.event.piece !== part.piece ||
      given.event.givenBy !== part.relayedFrom ||
      given.event.label !== part.label ||
      given.event.brief !== part.text ||
      work.label !== part.label
    )
      return null
    if (given.ordinal >= first) {
      if (!since.slice(0, ended).some((row) => row.ordinal === given.ordinal)) return null
    } else {
      // A queued give can precede its input. Bound and read that interval too: any previous
      // delivery, rebrief, take-back or ending of this piece prevents recovery of the old give.
      const count = opened.ordinal - given.ordinal
      if (count < 1 || count > THE_ROWS_A_REFUSED_TURN_IS_READ_IN) return null
      const before = store.eventsFrom(sessionId, given.ordinal, count)
      if (before.length !== count || before.some((row, at) => row.ordinal !== given.ordinal + at)) {
        return null
      }
      if (
        before.some(({ event }) => {
          if (event.type === 'user_turn') {
            return theMessagesOf(event).some(
              (one) => one.piece === part.piece || one.drives === part.piece,
            )
          }
          return (
            'piece' in event &&
            event.piece === part.piece &&
            event.type !== 'work_given' &&
            event.type !== 'message_queued'
          )
        })
      )
        return null
    }
    return { opened: opened.ordinal, drives, piece: part.piece }
  } catch (error) {
    console.warn(`runtime host could not read ${sessionId}'s refused turn: ${errorMessage(error)}`)
    return null
  }
}

export {
  A_REOPEN_WAITS_FOR,
  type BringingBack,
  compactionClearsContext,
  itCanNeverBeReopened,
  type RefusedInputReference,
  REOPEN_LOOP_GUARD_MS,
  SET_ASIDE_FOR,
  type SetAsideFor,
  theProviderLostIt,
  theSignInChanged,
  type WhatAReopenWaitsFor,
  whyNoSettingForItsNextStart,
}
