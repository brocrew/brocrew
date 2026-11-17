import type { WorkspaceServiceRead } from './service-read'
import type { TurnAsItEnded } from '../../../db/turn-evidence-read'
import { DEFAULT_PROFILE_ID } from '../../../../shared/runtime-ipc'
import type { SessionStore } from '../../../db/session-store'
import {
  NO_CUTS_KEPT,
  isFinal,
  withoutOldCuts,
  type CutRecord,
  type CutKind,
  newNoticeId,
  type CutState,
  type KeptCuts,
  type NotContinuedBecause,
} from '../../../turns-the-app-cut-file'
import { errorMessage } from '../../../runtime/session-disclosures'
import type { CutTurnInput, CutsKept } from '../../workspace'

const A_CUT_TURN_IS_CONTINUED_WITHIN_MS = 60 * 60_000
const AUTOMATIC_CONTINUATIONS_IN_A_ROW = 2
const A_LIMIT_IS_WAITED_FOR_AT_MOST_MS = 24 * 60 * 60_000

function continuationsInARow(before: CutRecord | undefined, aContinuation: boolean): number {
  if (!aContinuation) return 0
  return before?.state === 'sent' ? (before.inARow ?? 0) + 1 : 1
}

function theTurnWasCut(kind: CutKind, turn: TurnAsItEnded, generation: number): boolean {
  if (turn.generation !== generation || turn.stopAsked) return false
  switch (kind) {
    case 'quit':
      return turn.ending === 'unknown' || (turn.ending === 'interrupted' && turn.theAppsWord)
    case 'crash':
      return turn.ending === 'unknown'
    case 'program':
      return (
        !turn.refused &&
        !turn.endedOnALimit &&
        (turn.ending === 'unknown' || (turn.ending === 'failed' && turn.theAppsWord))
      )
    case 'limit':
      return !turn.refused && turn.endedOnALimit
  }
}

const sameState = (a: CutState, b: CutState): boolean =>
  typeof a === 'string' ? a === b : typeof b !== 'string' && a.ended === b.ended

/** The existing cut/life owner and startup fold; live slots and continuation effects stay in the host. */
export type CutOwnerStore = Pick<SessionStore,
  'theOpenTurn' | 'howATurnEnded' | 'whatBecameOfAMessage' | 'find' | 'aLifeOpenedTheTurn' | 'theNewestTurn'>

export function createCutsOwner(
  read: () => KeptCuts,
  write: (kept: KeptCuts) => void,
  store: CutOwnerStore,
  services: Pick<WorkspaceServiceRead, 'pieceToContinue'>,
  now: () => number,
): CutsKept {
  let kept: KeptCuts = NO_CUTS_KEPT
  let readable = true
  const current = (): KeptCuts => kept
  const save = (next: KeptCuts): boolean => {
    try {
      write(next)
      kept = next
      return true
    } catch (error) {
      console.warn(`runtime host could not keep the turns it cut: ${errorMessage(error)}`)
      return false
    }
  }
  const record = (input: CutTurnInput, kind: CutRecord['kind']): CutRecord => ({
    turn: input.turn,
    generation: input.generation,
    kind,
    cutAt: input.at,
    inARow: continuationsInARow(current().cuts[input.conversation], input.aContinuation),
    provider: input.provider,
    profile: input.profile,
    expected: input.expected,
    noticeId: input.noticeId,
    aPersonStartedIt: input.aPersonStartedIt,
    state: 'pending',
    at: input.at,
  })
  const keepRecord = (conversation: string, next: CutRecord): boolean =>
    save({ ...current(), cuts: { ...current().cuts, [conversation]: next } })
  return {
    async read() { return read() },
    async write(next) {
      write(next)
      kept = next
    },
    async hydrate(now) {
      try {
        kept = withoutOldCuts(read(), now)
        readable = true
      } catch (error) {
        readable = false
        throw error
      }
    },
    async snapshot() { return { readable, kept: current() } },
    async transition(conversation, noticeId, from, state, at) {
      const before = current().cuts[conversation]
      if (before?.noticeId !== noticeId || !sameState(before.state, from)) return false
      return keepRecord(conversation, { ...before, state, at })
    },
    async end(conversation, noticeId, why, at) {
      const before = current().cuts[conversation]
      if (before?.noticeId !== noticeId || isFinal(before.state)) return false
      return keepRecord(conversation, { ...before, state: { ended: why }, at })
    },
    async reconcileLaunch(leftRunning, launchedAt, now, ownerIds) {
      const owners = ownerIds === undefined ? undefined : new Set(ownerIds)
      const continuing = new Set<string>()
      try {
        const cuts: Record<string, CutRecord> = { ...current().cuts }
        const piecesOn = new Map<string, string>()
        const end = (conversation: string, why: NotContinuedBecause): void => {
          const record = cuts[conversation]
          if (record !== undefined) cuts[conversation] = { ...record, state: { ended: why }, at: now }
        }
        for (const [conversation, record] of Object.entries(cuts)) {
          if (owners !== undefined && !owners.has(conversation)) continue
          if (record.state === 'starting') end(conversation, 'start-uncertain')
          else if (record.state === 'queued') {
            const became = store.whatBecameOfAMessage(conversation, record.noticeId)
            if (became === 'sent') cuts[conversation] = { ...record, state: 'sent', at: now }
            else end(conversation, became === 'absent' ? 'never-queued' : 'handover-uncertain')
          }
        }
        for (const left of leftRunning) {
          if (owners !== undefined && !owners.has(left.sessionId)) continue
          if (left.turn === null) continue
          const blocked = left.turn.blocked || left.status === 'waiting_permission'
          // A quit that kept this turn and then died before closing it: it stands, unless the turn
          // has since come to wait on a person.
          if (cuts[left.sessionId]?.turn === left.turn.id) {
            if (blocked) end(left.sessionId, 'blocked')
            continue
          }
          const recorded = store.find(left.sessionId)
          if (recorded === null) continue
          const life = current().lives[left.sessionId]
          const asItStands = store.howATurnEnded(left.sessionId, left.turn.id)
          cuts[left.sessionId] = {
            turn: left.turn.id,
            generation: left.turn.generation,
            kind: 'crash',
            cutAt: left.lastAt ?? left.turn.openedAt,
            inARow: continuationsInARow(cuts[left.sessionId], asItStands?.aContinuation === true),
            provider: recorded.provider,
            profile: recorded.profileId ?? DEFAULT_PROFILE_ID,
            // Only the account of the life the ledger shows opened this turn.
            expected:
              life !== undefined &&
              store.aLifeOpenedTheTurn(left.sessionId, left.turn.id, life)
                ? life.identity
                : null,
            noticeId: newNoticeId(),
            aPersonStartedIt: false,
            state: blocked ? { ended: 'blocked' } : 'pending',
            at: now,
          }
        }
        for (const [conversation, record] of Object.entries(cuts)) {
          if (owners !== undefined && !owners.has(conversation)) continue
          if (record.state !== 'pending') continue
          // A limit's is as old as its reset, which may still be ahead.
          const since = record.kind === 'limit' ? (record.resetsAt ?? record.cutAt) : record.cutAt
          if (launchedAt - since > A_CUT_TURN_IS_CONTINUED_WITHIN_MS) {
            end(conversation, 'too-old')
            continue
          }
          const turn = store.howATurnEnded(conversation, record.turn)
          if (turn === null || !theTurnWasCut(record.kind, turn, record.generation)) {
            end(conversation, 'not-cut')
            continue
          }
          // A turn has gone in since: a continuation of the cut one would come after newer work.
          if (store.theNewestTurn(conversation) !== record.turn) {
            end(conversation, 'overtaken')
            continue
          }
          if ((record.inARow ?? 0) >= AUTOMATIC_CONTINUATIONS_IN_A_ROW) {
            end(conversation, 'continued-twice')
            continue
          }
          if (record.expected === null) {
            end(conversation, 'account-not-known')
            continue
          }
          // A service goes on only with the piece it was on, which this launch keeps: with none, or
          // with one that can't be told, or a cut turn whose words named other work, beside it or
          // not, it has nothing of its own to go on with. Words that can't be read leave no piece
          // to be told: the queue's fold reads every turn's row from a service's first give on.
          const service = services.pieceToContinue(conversation, turn.piecesItNamed)
          if (service === false) {
            end(conversation, 'a-service')
            continue
          }
          if (service !== null) piecesOn.set(conversation, service)
          cuts[conversation] = { ...record, aPersonStartedIt: turn.aPersonStartedIt }
          continuing.add(conversation)
        }
        if (!save({ ...current(), cuts })) return []
        return [...continuing].map((conversation) => ({
          conversation,
          ...(cuts[conversation]?.noticeId === undefined ? {} : { noticeId: cuts[conversation]!.noticeId }),
          piece: piecesOn.get(conversation) ?? null,
        }))
      } catch (error) {
        console.warn(`runtime host could not read the turns it cut: ${errorMessage(error)}`)
        return []
      }
    },
    async recordQuit(inputs) {
      if (inputs.length === 0) return true
      try {
        const cuts = { ...current().cuts }
        let found = false
        for (const input of inputs) {
          const turn = store.theOpenTurn(input.conversation)
          if (turn === null || turn.blocked) continue
          const asItStands = store.howATurnEnded(input.conversation, turn.id)
          cuts[input.conversation] = record({ ...input,
            turn: turn.id, generation: turn.generation,
            aContinuation: asItStands?.aContinuation === true,
            noticeId: newNoticeId(),
          }, 'quit')
          found = true
        }
        return !found || save({ ...current(), cuts })
      } catch (error) {
        console.warn(`runtime host could not keep the turns its quit cuts: ${errorMessage(error)}`)
        return false
      }
    },
    async recordProgramCut(input) {
      const service = services.pieceToContinue(input.conversation, input.piecesItNamed)
      const inARow = continuationsInARow(current().cuts[input.conversation], input.aContinuation)
      const why: NotContinuedBecause | null = input.blocked ? 'blocked'
        : inARow >= AUTOMATIC_CONTINUATIONS_IN_A_ROW ? 'continued-twice'
        : service === false ? 'a-service'
        : input.expected === null ? 'account-not-known' : null
      const at = now()
      const settled: CutRecord = {
        turn: input.turn, generation: input.generation, kind: 'program', cutAt: at,
        inARow, provider: input.provider, profile: input.profile, expected: input.expected,
        noticeId: newNoticeId(), aPersonStartedIt: input.aPersonStartedIt,
        state: why === null ? 'pending' : { ended: why }, at,
      }
      return keepRecord(input.conversation, settled)
        ? { record: settled, piece: typeof service === 'string' ? service : null } : null
    },
    async recordLimitCut(input, limit) {
      const at = now()
      const inARow = continuationsInARow(current().cuts[input.conversation], input.aContinuation)
      const service = services.pieceToContinue(input.conversation, input.piecesItNamed)
      const why: NotContinuedBecause | null = input.blocked ? 'blocked'
        : limit.resetsAt === undefined ? 'no-reset'
        : limit.creditsRequired === true ? 'credits-required'
        : limit.resetsAt - at > A_LIMIT_IS_WAITED_FOR_AT_MOST_MS ? 'reset-too-far'
        : inARow >= AUTOMATIC_CONTINUATIONS_IN_A_ROW ? 'continued-twice'
        : service === false ? 'a-service'
        : input.expected === null ? 'account-not-known' : null
      const settled: CutRecord = {
        turn: input.turn, generation: input.generation, kind: 'limit', cutAt: at,
        ...(limit.resetsAt === undefined ? {} : { resetsAt: limit.resetsAt }),
        inARow, provider: input.provider, profile: input.profile, expected: input.expected,
        noticeId: newNoticeId(), aPersonStartedIt: input.aPersonStartedIt,
        state: why === null ? 'pending' : { ended: why }, at,
      }
      return keepRecord(input.conversation, settled)
        ? { record: settled, piece: typeof service === 'string' ? service : null } : null
    },
    async recordLife(conversation, life) {
      const was = current().lives[conversation]
      if (was?.generation === life.generation && was.launched === life.launched &&
          was.identity === life.identity) return true
      return save({ ...current(), lives: { ...current().lives, [conversation]: life } })
    },
    async forgetConversations(conversations) {
      const gone = new Set(conversations)
      const before = current()
      const cuts = Object.fromEntries(Object.entries(before.cuts).filter(([id]) => !gone.has(id)))
      const lives = Object.fromEntries(Object.entries(before.lives).filter(([id]) => !gone.has(id)))
      if (Object.keys(cuts).length === Object.keys(before.cuts).length &&
          Object.keys(lives).length === Object.keys(before.lives).length) return
      const next = { ...before, cuts, lives }
      if (!save(next)) kept = next
    },
  }
}
