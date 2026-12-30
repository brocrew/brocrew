import { type Stops } from './helpers/cut-account-cases'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { describe, expect, it, vi } from 'vitest'
import { FakeRuntime, FakeSessionHandle } from '@brobot2/runtime/testing'
import { THE_APP_ITSELF } from './helpers/giver-notice-host'
import { agentCallerId, agentToolsFor } from '../src/main/runtime/agent-tools'
import { aTurnTheAppCutText } from '../src/main/runtime/host-split/wakes-and-restarts'
import { turnsTheAppCutIn } from '../src/main/turns-the-app-cut-file'
import {
  installCutFixture,
  CUT,
  SOON,
  TOO_LATE,
  GAP,
  ACCOUNT_WAIT,
  PROGRAM_WAIT,
  LIMIT_GAP,
  LIMIT_LOOK,
  waitFor,
  settle,
  aGate,
  root,
  now,
  handles,
  clock,
  window,
  setClock,
  starts,
  continuations,
  stateOf,
  ledger,
  providerIdOf,
  askedFor,
  running,
  theLimitIsReached,
  aTurnRunsIn,
} from './helpers/a-cut-turn-fixture'

/**
 * The third part of `a-turn-the-app-cut-is-continued-once.test.ts`, split by behaviour: a turn whose
 * program stopped, and a turn its usage limit ended. Same fixture, same describe name, so every test
 * keeps its full name.
 */

describe('a turn the app cut is continued once, on the account it ran on', () => {
  installCutFixture()

  /** The conversation's latest provider handle. */
  const itsHandle = (id: string): FakeSessionHandle => {
    const ref = providerIdOf(id)
    const found = handles.filter((one) => one.ref.sessionId === ref).at(-1)
    if (found === undefined) throw new Error(`${id} has no provider handle`)
    return found
  }
  /** Its provider's program stops while its turn runs, as a process that exits ends a session. */
  const itsProgramStops = (id: string): void => {
    itsHandle(id).simulateError('the provider process exited', true)
  }
  /** Its running turn ends on Claude's usage limit, which resets this long from now. */
  const itsTurnMeetsTheLimit = (
    id: string,
    resetsInMs: number | null,
    more: { readonly creditsRequired?: true } = {},
  ): number => {
    const resetsAt = clock + (resetsInMs ?? 0)
    const fake = itsHandle(id) as unknown as {
      push(event: unknown): void
      machine: { completeTurn(outcome: string, message?: string, limit?: unknown): void }
    }
    // ⚑ As Claude's adapter says it first: the limit's own line, which the hold reads.
    const resets = resetsInMs === null ? '' : `; resets ${new Date(resetsAt).toISOString()}`
    fake.push({
      type: 'error',
      message: `claude is rate-limited (five_hour) — the turn may stall until it resets${resets}`,
      fatal: false,
    })
    fake.machine.completeTurn('failed', 'You have reached your usage limit.', {
      provider: 'claude',
      window: 'five_hour',
      ...(resetsInMs === null ? {} : { resetsAt }),
      ...more,
    })
    return resetsAt
  }
  /** What its conversation was told of its program's end, and whether the app goes on by itself. */
  const saysOfItsStop = (id: string): string[] =>
    ledger(id).flatMap((one) =>
      one.type !== 'error' || one.programStopped === undefined
        ? []
        : one.programStopped.startsAgain
          ? ['carries on']
          : [one.fatal ? 'send a message' : 'no longer carries on'],
    )
  /** The person's own Stop, as a window asks it. */
  const aPersonCloses = (id: string): Promise<void> => now.host.close(id, window)

  /** The conversation a press in the table below is about. */
  let handedTo = ''

  describe('a program that stopped while its turn ran', () => {
    it('continues a Codex program cut on a saved key, which names no account, as it does any other', async () => {
      const a = await aTurnRunsIn({ provider: 'codex', savedKeyRevision: 17 })
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
      try {
        itsProgramStops(a)
        await vi.advanceTimersByTimeAsync(PROGRAM_WAIT)
        await vi.waitFor(() => expect(stateOf(a)).toBe('sent'), { timeout: 10_000 })
        expect(continuations(a)).toEqual([aTurnTheAppCutText('program', CUT, clock, 'codex')])
        expect(askedFor(now, a)).toBe(2)
      } finally {
        vi.useRealTimers()
      }
    })

    it('continues a Codex saved-key turn after a quit: no account is named on either side', async () => {
      const a = await aTurnRunsIn({ provider: 'codex', savedKeyRevision: 17 })
      await now.host.closeAll()
      starts(SOON, { provider: 'codex', savedKeyRevision: 17 })
      await waitFor(() => continuations(a).length === 1, 'the continuation')
      await settle()
      expect(stateOf(a)).toBe('sent')
    })

    it('⛔ does not continue a Codex saved-key turn after a crash: a crash cannot tell no account from a failed reading', async () => {
      const a = await aTurnRunsIn({ provider: 'codex', savedKeyRevision: 17 })
      starts(SOON, { provider: 'codex', savedKeyRevision: 17 })
      await waitFor(() => typeof stateOf(a) === 'object', 'the unknown account decision')
      expect(continuations(a)).toEqual([])
      expect(stateOf(a)).toEqual({ ended: 'account-not-known' })
    })

    it('⛔ a replaced key names no account either, so its cut is continued too, and a named account on one side only is not', async () => {
      const a = await aTurnRunsIn({ provider: 'codex', savedKeyRevision: 17 })
      await now.host.closeAll()
      starts(SOON, { provider: 'codex', savedKeyRevision: 18 })
      await waitFor(() => continuations(a).length === 1, 'the continuation')
      await settle()
      expect(stateOf(a)).toBe('sent')

      const named = await aTurnRunsIn({ provider: 'codex', tag: 'native-account:fictional-a' })
      await now.host.closeAll()
      starts(SOON + 120_000, { provider: 'codex', savedKeyRevision: 17 })
      await waitFor(() => typeof stateOf(named) === 'object', 'the unknown account decision')
      expect(stateOf(named)).toEqual({ ended: 'account-not-known' })
      expect(continuations(named)).toEqual([])
    })

    it('is started once after the wait, and its words go as that life’s first turn', async () => {
      const a = await aTurnRunsIn()
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
      try {
        itsProgramStops(a)
        await vi.advanceTimersByTimeAsync(PROGRAM_WAIT - 1)
        expect(stateOf(a)).toBe('pending')
        expect(askedFor(now, a)).toBe(1)

        await vi.advanceTimersByTimeAsync(1)
        await vi.waitFor(() => expect(stateOf(a)).toBe('sent'), { timeout: 10_000 })
        expect(askedFor(now, a)).toBe(2)
        expect(now.startedAt.at(-1)).toBeGreaterThanOrEqual(PROGRAM_WAIT)
        expect(continuations(a)).toEqual([aTurnTheAppCutText('program', CUT, clock, 'claude')])

        await vi.advanceTimersByTimeAsync(PROGRAM_WAIT)
        expect(askedFor(now, a)).toBe(2)
      } finally {
        vi.useRealTimers()
      }
    })

    it('⛔ a turn a stop was asked of: no cut, and no start', async () => {
      const a = await aTurnRunsIn()
      await now.host.interrupt(a, window)
      itsProgramStops(a)
      await waitFor(() => !running(now, a), 'the conversation to end')
      await new Promise((resolve) => setTimeout(resolve, PROGRAM_WAIT + 200))
      await settle()
      expect(stateOf(a)).toBeUndefined()
      expect(askedFor(now, a)).toBe(1)
      expect(continuations(a)).toEqual([])
    })

    it('⛔ a login its provider refused is not a stopped program', async () => {
      const a = await aTurnRunsIn()
      const fake = itsHandle(a) as unknown as {
        push(event: unknown): void
        machine: { fatalAfterReportedError(said: { loginRefused: boolean }): void }
        queue: { close(): void }
      }
      fake.push({ type: 'error', message: 'token expired', fatal: true, cause: 'auth_stale' })
      fake.machine.fatalAfterReportedError({ loginRefused: true })
      fake.queue.close()
      await waitFor(() => !running(now, a), 'the conversation to end')
      await new Promise((resolve) => setTimeout(resolve, PROGRAM_WAIT + 200))
      await settle()
      expect(stateOf(a)).toBeUndefined()
      expect(continuations(a)).toEqual([])
    })

    it('a continuation whose program stops again is continued once more, and a third stop waits for a person', async () => {
      const a = await aTurnRunsIn()
      itsProgramStops(a)
      await waitFor(() => stateOf(a) === 'sent', 'the first continuation to be sent')
      await settle()
      itsProgramStops(a)
      await waitFor(() => continuations(a).length === 2, 'the second continuation')
      await waitFor(() => stateOf(a) === 'sent', 'the second continuation to be sent')
      await settle()
      itsProgramStops(a)
      await waitFor(() => !running(now, a), 'the conversation to end a third time')
      await new Promise((resolve) => setTimeout(resolve, PROGRAM_WAIT + 200))
      await settle()
      expect(stateOf(a)).toEqual({ ended: 'continued-twice' })
      expect(saysOfItsStop(a)).toEqual(['carries on', 'carries on', 'send a message'])
      expect(askedFor(now, a)).toBe(3)
      expect(continuations(a)).toHaveLength(2)
    })

    it('any mix counts toward the two: a program’s continuation, then a limit’s, then a third cut waits', async () => {
      const a = await aTurnRunsIn({ limitLookMs: LIMIT_LOOK })
      itsProgramStops(a)
      await waitFor(() => stateOf(a) === 'sent', 'the first continuation to be sent')
      await settle()
      const resetsAt = itsTurnMeetsTheLimit(a, 60 * 60_000)
      await settle()
      expect(stateOf(a)).toBe('pending')
      setClock(resetsAt + 1_000)
      await waitFor(() => continuations(a).length === 2, 'the second continuation')
      await waitFor(() => stateOf(a) === 'sent', 'the second continuation to be sent')
      await settle()
      itsProgramStops(a)
      await waitFor(() => typeof stateOf(a) === 'object', 'the third cut to end')
      await settle()
      expect(stateOf(a)).toEqual({ ended: 'continued-twice' })
      expect(continuations(a)).toHaveLength(2)
    })

    it('⛔ on another account when it starts again: not continued, and that life is stopped again', async () => {
      const a = await aTurnRunsIn()
      itsProgramStops(a)
      await waitFor(() => !running(now, a), 'the conversation to end')
      ;(now.stops as { account?: Stops['account'] }).account = 'bea'
      await waitFor(() => typeof stateOf(a) === 'object', 'the cut to end')
      await settle()
      expect(stateOf(a)).toEqual({ ended: 'not-same-account' })
      expect(continuations(a)).toEqual([])
      expect(running(now, a)).toBe(false)
    })

    it('⛔ a person who writes first: the start their words make carries no stale continuation', async () => {
      const a = await aTurnRunsIn()
      itsProgramStops(a)
      await waitFor(() => !running(now, a), 'the conversation to end')
      const sent = await now.host.startAndSend(a, 'are you there?', window)
      expect('notSent' in sent, JSON.stringify(sent)).toBe(false)
      await waitFor(() => typeof stateOf(a) === 'object', 'the cut to end')
      await settle()
      expect(stateOf(a)).toEqual({ ended: 'overtaken' })
      expect(continuations(a)).toEqual([])
      expect(askedFor(now, a)).toBe(2)
    })

    it('⛔ a start that fails is not tried again', async () => {
      const a = await aTurnRunsIn({ startsFailFor: 'agent-a' })
      itsProgramStops(a)
      await waitFor(() => typeof stateOf(a) === 'object', 'the cut to end')
      await new Promise((resolve) => setTimeout(resolve, PROGRAM_WAIT + 200))
      await settle()
      expect(stateOf(a)).toEqual({ ended: 'start-failed' })
      expect(askedFor(now, a)).toBe(2)
      expect(saysOfItsStop(a)).toEqual(['carries on', 'no longer carries on'])
      expect(continuations(a)).toEqual([])
    })

    it('⛔ a newer cut during the wait is not the program’s wake to act on: a limit’s waits for its reset', async () => {
      const a = await aTurnRunsIn({ limitLookMs: LIMIT_LOOK, programWaitMs: 4 * PROGRAM_WAIT })
      itsProgramStops(a)
      await waitFor(() => !running(now, a), 'the conversation to end')
      const sent = await now.host.startAndSend(a, 'are you there?', window)
      expect('notSent' in sent, JSON.stringify(sent)).toBe(false)
      await waitFor(() => running(now, a), 'the person’s start')
      await settle()
      const resetsAt = itsTurnMeetsTheLimit(a, 60 * 60_000)
      await settle()
      expect(turnsTheAppCutIn(now.db).read().cuts[a]?.kind).toBe('limit')
      expect(saysOfItsStop(a)).toEqual(['carries on', 'no longer carries on'])
      await new Promise((resolve) => setTimeout(resolve, 4 * PROGRAM_WAIT + 300))
      await settle()
      expect(stateOf(a)).toBe('pending')
      setClock(resetsAt + 1_000)
      await waitFor(() => continuations(a).length === 1, 'the limit’s continuation')
      expect(continuations(a)).toEqual([
        aTurnTheAppCutText('limit', resetsAt - 60 * 60_000, clock, 'claude'),
      ])
    })

    it('a teardown that outlasts the wait: its start waits it out, then continues it', async () => {
      const teardown = aGate()
      const a = await aTurnRunsIn({ closeWaitsFor: teardown })
      itsProgramStops(a)
      try {
        await waitFor(() => stateOf(a) === 'starting', 'the restart to wait for teardown')
        await settle()
        expect(stateOf(a)).toBe('starting')
        expect(askedFor(now, a)).toBe(1)
        expect(continuations(a)).toEqual([])
      } finally {
        teardown.open()
      }
      await waitFor(() => continuations(a).length === 1, 'the continuation')
      await waitFor(() => stateOf(a) === 'sent', 'the continuation to be sent')
      expect(askedFor(now, a)).toBe(2)
    })

    it('⛔ a person who writes while that teardown is held: their words go, and no stale continuation', async () => {
      const teardown = aGate()
      const a = await aTurnRunsIn({ closeWaitsFor: teardown })
      itsProgramStops(a)
      let sending: ReturnType<typeof now.host.startAndSend>
      try {
        await waitFor(() => stateOf(a) === 'starting', 'the restart to wait for teardown')
        sending = now.host.startAndSend(a, 'are you there?', window)
      } finally {
        teardown.open()
      }
      const sent = await sending
      expect('notSent' in sent, JSON.stringify(sent)).toBe(false)
      await waitFor(() => typeof stateOf(a) === 'object', 'the cut to end')
      await settle()
      expect(stateOf(a)).toEqual({ ended: 'overtaken' })
      expect(continuations(a)).toEqual([])
    })

    it('a quit during the wait: the next launch continues it once', async () => {
      const a = await aTurnRunsIn()
      itsProgramStops(a)
      await waitFor(() => !running(now, a), 'the conversation to end')
      await now.host.closeAll()
      expect(stateOf(a)).toBe('pending')
      starts(SOON)
      await waitFor(() => continuations(a).length === 1, 'the continuation')
      await settle()
      expect(askedFor(now, a)).toBe(1)
      expect(stateOf(a)).toBe('sent')
    })

    it('⛔ …but not more than an hour after it stopped', async () => {
      const a = await aTurnRunsIn()
      itsProgramStops(a)
      await waitFor(() => !running(now, a), 'the conversation to end')
      await now.host.closeAll()
      starts(TOO_LATE)
      await settle()
      expect(askedFor(now, a)).toBe(0)
      expect(stateOf(a)).toEqual({ ended: 'too-old' })
      expect(saysOfItsStop(a)).toEqual(['carries on', 'no longer carries on'])
    })

    it('a pause during the wait: it carries on once the person resumes', async () => {
      const a = await aTurnRunsIn()
      itsProgramStops(a)
      await waitFor(() => !running(now, a), 'the conversation to end')
      await now.host.pause('pause', window)
      await new Promise((resolve) => setTimeout(resolve, PROGRAM_WAIT + 4 * GAP + 400))
      await settle()
      expect(stateOf(a)).not.toBe('sent')
      expect(saysOfItsStop(a)).toEqual(['carries on'])
      await now.host.pause('resume', window)
      await waitFor(() => stateOf(a) === 'sent', 'the continuation to be sent')
      expect(continuations(a)).toHaveLength(1)
      expect(saysOfItsStop(a)).toEqual(['carries on'])
    })

    it('⛔ a person who archives it during the wait: it does not carry on, and says so', async () => {
      const a = await aTurnRunsIn()
      itsProgramStops(a)
      await waitFor(() => !running(now, a), 'the conversation to end')
      expect(await now.host.archiveConversation(a)).toMatchObject({ done: true })
      await waitFor(() => typeof stateOf(a) === 'object', 'the cut to end')
      await settle()
      expect(continuations(a)).toEqual([])
      expect(saysOfItsStop(a)).toEqual(['carries on', 'no longer carries on'])
    })

    it.each([
      ['Close', () => now.host.close(handedTo, window)],
      ['Stop now', () => now.host.pause('stopTurns', window)],
      ['Emergency stop', () => now.host.pause('endProcesses', window)],
    ] as const)(
      '⛔ a person who presses %s in that wait: it starts again only for new words',
      async (_, press) => {
        const a = (handedTo = await aTurnRunsIn())
        itsProgramStops(a)
        await waitFor(() => !running(now, a), 'the conversation to end')
        await press()
        expect(stateOf(a)).toEqual({ ended: 'stopped' })
        expect(now.store.lastAskToStop(a)).toMatchObject({ by: 'a-person' })
        await new Promise((resolve) => setTimeout(resolve, PROGRAM_WAIT + 4 * GAP + 400))
        await now.host.pause('resume', window)
        await settle()
        expect(askedFor(now, a)).toBe(1)
        expect(continuations(a)).toEqual([])
        const sent = await now.host.startAndSend(a, 'go on, please', window)
        expect('notSent' in sent, JSON.stringify(sent)).toBe(false)
        expect(askedFor(now, a)).toBe(2)
      },
    )

    it.each(['stopTurns', 'endProcesses'] as const)(
      '⛔ %s once it has started again and only holds its words: they do not go after Resume',
      async (act) => {
        const a = await aTurnRunsIn()
        itsProgramStops(a)
        await waitFor(() => !running(now, a), 'the conversation to end')
        await now.host.pause('pause', window)
        await waitFor(() => stateOf(a) === 'queued', 'its words to be held')
        await now.host.pause(act, window)
        expect(stateOf(a)).toEqual({ ended: 'stopped' })
        await now.host.pause('resume', window)
        await settle()
        expect(continuations(a)).toEqual([])
        expect(now.store.messagesWaitingIn(a)).toEqual([])
      },
    )

    it('a pause in that wait only holds it: it carries on once resumed', async () => {
      const a = await aTurnRunsIn()
      itsProgramStops(a)
      await waitFor(() => !running(now, a), 'the conversation to end')
      await now.host.pause('pause', window)
      await new Promise((resolve) => setTimeout(resolve, PROGRAM_WAIT + 4 * GAP + 400))
      expect(continuations(a)).toEqual([])
      await now.host.pause('resume', window)
      await waitFor(() => stateOf(a) === 'sent', 'the continuation to be sent')
      expect(continuations(a)).toHaveLength(1)
    })
  })

  describe('a turn its usage limit ended', () => {
    const anHour = 60 * 60_000
    const limited = { limitLookMs: LIMIT_LOOK } as const

    /** What Waiting on you lists of its work, once the app has looked at it. */
    const waitingOnYou = async (): Promise<string[]> => {
      await (
        now.host as unknown as { workReconciler: { run(): Promise<void> } }
      ).workReconciler.run()
      return now.host.workIncidentsForAPerson().rows.map((one) => one.kind)
    }

    it('is continued once its limit resets, on the life still running', async () => {
      const a = await aTurnRunsIn(limited)
      const resetsAt = itsTurnMeetsTheLimit(a, anHour)
      await settle()
      expect(stateOf(a)).toBe('pending')
      expect(continuations(a)).toEqual([])
      setClock(resetsAt + 1_000)
      await waitFor(() => continuations(a).length === 1, 'the continuation')
      await settle()
      expect(continuations(a)).toEqual([aTurnTheAppCutText('limit', CUT, clock, 'claude')])
      expect(stateOf(a)).toBe('sent')
      expect(askedFor(now, a)).toBe(1)
    })

    it('is started once for it after its reset, when the app stopped it meanwhile', async () => {
      const a = await aTurnRunsIn(limited)
      const resetsAt = itsTurnMeetsTheLimit(a, anHour)
      await settle()
      await now.host.close(a, THE_APP_ITSELF)
      expect(stateOf(a)).toBe('pending')
      setClock(resetsAt + 1_000)
      await waitFor(() => continuations(a).length === 1, 'the continuation')
      await settle()
      expect(askedFor(now, a)).toBe(2)
      expect(stateOf(a)).toBe('sent')
    })

    /** What a window that opens its record during a pause is told of the words that wait there. */
    const toldWhilePaused = async (id: string) =>
      (await now.host.look(id, window, false)).queued.map(({ text, paused, holdReason }) => ({
        text,
        paused,
        resetsAt: holdReason?.resetsAt,
      }))

    it.each(['a person’s words', 'another agent’s words'])(
      '%s beside it wait for the reset, not for Resume, and the record says so',
      async (whose) => {
        const by = whose === 'a person’s words' ? window : { ownerId: agentCallerId('a-neighbour') }
        const a = await aTurnRunsIn(limited)
        const resetsAt = itsTurnMeetsTheLimit(a, anHour)
        await settle()
        await now.host.pause('pause', window)
        await now.host.queueMessage(a, 'Water the beds', by)
        await now.host.closeAll()
        starts(SOON, limited)
        await now.host.pause('pause', window)
        const told = [{ text: 'Water the beds', paused: true, resetsAt }]
        expect(await toldWhilePaused(a)).toEqual(told)
        await now.host.pause('resume', window)
        await settle()
        expect(now.store.messagesWaitingIn(a)).toHaveLength(1)
        expect(askedFor(now, a)).toBe(0)
      },
    )

    it('another agent’s words wait for a limit that stands after Resume, and the record says so', async () => {
      const a = await aTurnRunsIn({ turnsStayOpen: false })
      await now.host.pause('pause', window)
      await now.host.queueMessage(a, 'Water the beds', { ownerId: agentCallerId('a-neighbour') })
      await now.host.queueMessage(a, 'And the pots', window)
      theLimitIsReached()
      await now.host.closeAll()
      // The turn of the person's words stays open: one that ends says that the limit has cleared.
      starts(SOON, { turnsStayOpen: true })
      await now.host.pause('pause', window)
      const told = await toldWhilePaused(a)
      expect(told.map(({ text }) => text)).toEqual(['Water the beds', 'And the pots'])
      expect(told.map(({ paused }) => paused)).toEqual([true, true])
      expect(told[0]!.resetsAt).toBeGreaterThan(clock)
      expect(told[1]!.resetsAt).toBeUndefined()
      await now.host.pause('resume', window)
      await waitFor(() => now.store.messagesWaitingIn(a).length === 1, 'the person’s words to go')
      await settle()
      expect(now.store.messagesWaitingIn(a).map(({ text }) => text)).toEqual(['Water the beds'])
    })

    it('⛔ a person who closes it ends its wait', async () => {
      const a = await aTurnRunsIn(limited)
      const resetsAt = itsTurnMeetsTheLimit(a, anHour)
      await settle()
      await aPersonCloses(a)
      expect(stateOf(a)).toEqual({ ended: 'stopped' })
      setClock(resetsAt + 1_000)
      await settle()
      expect(askedFor(now, a)).toBe(1)
      expect(continuations(a)).toEqual([])
    })

    /** How often it says that a person has to write. */
    const saysItWaitsForWords = (id: string): number =>
      ledger(id).filter(
        (one) =>
          one.type === 'error' && one.presentation?.message === 'Send a message to carry on.',
      ).length

    it.each([
      ['Close', 'still runs', () => now.host.close(handedTo, window)],
      ['Close', 'was stopped for being idle', () => now.host.close(handedTo, window)],
      ['Stop now', 'still runs', () => now.host.pause('stopTurns', window)],
      ['Stop now', 'was stopped for being idle', () => now.host.pause('stopTurns', window)],
      ['Emergency stop', 'still runs', () => now.host.pause('endProcesses', window)],
      [
        'Emergency stop',
        'was stopped for being idle',
        () => now.host.pause('endProcesses', window),
      ],
    ] as const)(
      '⛔ a person who presses %s while its program %s: nothing goes on at the reset, and it says so',
      async (_, program, press) => {
        const a = (handedTo = await aTurnRunsIn(limited))
        const resetsAt = itsTurnMeetsTheLimit(a, anHour)
        await settle()
        if (program !== 'still runs') await now.host.close(a, THE_APP_ITSELF)
        await press()
        await now.host.pause('resume', window)
        setClock(resetsAt + 1_000)
        await new Promise((resolve) => setTimeout(resolve, 4 * LIMIT_LOOK + 4 * LIMIT_GAP + 400))
        await settle()
        expect(continuations(a)).toEqual([])
        expect(stateOf(a)).toEqual({ ended: 'stopped' })
        expect(now.store.lastAskToStop(a)).toMatchObject({ by: 'a-person' })
        expect(saysItWaitsForWords(a)).toBe(1)
        // Listed as stopped, once: not again as a recovery nobody picked up.
        expect(await waitingOnYou()).toEqual(['stopped'])
        const before = ledger(a).filter((one) => one.type === 'user_turn').length
        const sent = await now.host.startAndSend(a, 'go on, please', window)
        expect('notSent' in sent, JSON.stringify(sent)).toBe(false)
        await waitFor(
          () => ledger(a).filter((one) => one.type === 'user_turn').length === before + 1,
          'the new words to go in',
        )
      },
    )

    it.each(['stopTurns', 'endProcesses'] as const)(
      '⛔ %s once its continuation is only held by a pause: it does not go after Resume',
      async (act) => {
        const a = await aTurnRunsIn(limited)
        const resetsAt = itsTurnMeetsTheLimit(a, anHour)
        await settle()
        await now.host.pause('pause', window)
        setClock(resetsAt + 1_000)
        await waitFor(() => stateOf(a) === 'queued', 'its words to be held')
        await now.host.pause(act, window)
        await now.host.pause('resume', window)
        await settle()
        expect(continuations(a)).toEqual([])
        expect(stateOf(a)).toEqual({ ended: 'stopped' })
        expect(now.store.messagesWaitingIn(a)).toEqual([])
        expect(saysItWaitsForWords(a)).toBe(1)
      },
    )

    it('⛔ Stop now after its background task ended in a pause: the notice waits for the next words', async () => {
      const starts = vi.spyOn(FakeRuntime.prototype, 'start')
      const a = await aTurnRunsIn(limited)
      const resetsAt = itsTurnMeetsTheLimit(a, anHour)
      await settle()
      await now.host.pause('pause', window)
      expect(await starts.mock.calls.at(-1)![0].keepsNotice!('The pots are watered.')).toBe(true)
      const row = () => window.livenessMessages.at(-1)!.liveness.queued?.[0]
      expect(row()).toBeDefined()
      expect(row()).not.toHaveProperty('withTheNextMessage')
      await now.host.pause('stopTurns', window)
      expect(row()).toMatchObject({ holdReason: null, withTheNextMessage: true })
      await now.host.pause('resume', window)
      setClock(resetsAt + 1_000)
      await new Promise((resolve) => setTimeout(resolve, 4 * LIMIT_LOOK + 4 * LIMIT_GAP + 400))
      const turns = () => ledger(a).flatMap((one) => (one.type === 'user_turn' ? [one.text] : []))
      expect(turns()).toHaveLength(1)
      expect(now.store.messagesWaitingIn(a)).toHaveLength(1)

      await now.host.send(a, 'and the lawn?', window)
      await waitFor(() => turns().join().includes('the lawn'), 'the new words to go in')
      expect(turns().join()).toMatch(/The pots are watered\.[^]*and the lawn\?/)
      expect(now.store.messagesWaitingIn(a)).toEqual([])
    })

    it('⛔ Stop now stays: a turn it starts by itself after Resume meets the limit, and nothing goes on at the reset', async () => {
      const a = await aTurnRunsIn(limited)
      itsTurnMeetsTheLimit(a, anHour)
      await settle()
      await now.host.pause('stopTurns', window)
      await now.host.pause('resume', window)
      const stopped = now.store.theNewestTurn(a)
      // As Claude does when a background command ends.
      ;(
        itsHandle(a) as unknown as { machine: { noteProviderWork(): void } }
      ).machine.noteProviderWork()
      await settle()
      expect(now.store.theNewestTurn(a)).not.toBe(stopped)
      const resetsAt = itsTurnMeetsTheLimit(a, anHour)
      await settle()
      setClock(resetsAt + 1_000)
      await new Promise((resolve) => setTimeout(resolve, 4 * LIMIT_LOOK + 4 * LIMIT_GAP + 400))
      await settle()
      expect(continuations(a)).toEqual([])
      expect(stateOf(a)).toEqual({ ended: 'stopped' })
    })

    it('a person who writes after Stop now ends the stop: the next limit is waited for as before', async () => {
      const a = await aTurnRunsIn(limited)
      itsTurnMeetsTheLimit(a, anHour)
      await settle()
      await now.host.pause('stopTurns', window)
      await now.host.pause('resume', window)
      await now.host.send(a, 'go on, please', window)
      await settle()
      const resetsAt = itsTurnMeetsTheLimit(a, anHour)
      await settle()
      expect(stateOf(a)).toBe('pending')
      setClock(resetsAt + 1_000)
      await waitFor(() => continuations(a).length === 1, 'the continuation')
    })

    it('words another agent writes after Stop now end the stop: the next limit is waited for', async () => {
      const a = await aTurnRunsIn(limited)
      const firstReset = itsTurnMeetsTheLimit(a, anHour)
      await settle()
      await now.host.pause('stopTurns', window)
      await now.host.pause('resume', window)
      setClock(firstReset + 1_000)
      const { sessionId: other } = await now.host.createSession(
        { provider: 'claude', profileId: 'agent-b', approvalMode: 'auto', cwd: root },
        window,
      )
      await settle()
      const written = await agentToolsFor(now.host, other)
        .tools.find((tool) => tool.name === 'message_agent')!
        .call({ agent: a, text: 'carry on with the other thing' })
      expect(written.structured).toMatchObject({ outcome: 'ok' })
      await settle()
      const resetsAt = itsTurnMeetsTheLimit(a, anHour)
      await settle()
      expect(stateOf(a)).toBe('pending')
      setClock(resetsAt + 1_000)
      await waitFor(() => continuations(a).length === 1, 'the continuation')
    })

    it('a quit while a pause holds its continuation is nobody’s stop: the next launch asks for a look', async () => {
      const a = await aTurnRunsIn(limited)
      const resetsAt = itsTurnMeetsTheLimit(a, anHour)
      await settle()
      await now.host.pause('pause', window)
      setClock(resetsAt + 1_000)
      await waitFor(() => stateOf(a) === 'queued', 'its words to be held')
      await now.host.closeAll()
      expect(stateOf(a)).toEqual({ ended: 'stopped' })
      starts(clock + 60_000, limited)
      await settle()
      expect(await waitingOnYou()).toEqual(['recovery-declined'])
    })

    it.each(['still runs', 'was stopped for being idle'] as const)(
      'a pause while its program %s only holds it: it goes on at the reset once resumed',
      async (program) => {
        const a = await aTurnRunsIn(limited)
        const resetsAt = itsTurnMeetsTheLimit(a, anHour)
        await settle()
        if (program !== 'still runs') await now.host.close(a, THE_APP_ITSELF)
        await now.host.pause('pause', window)
        await now.host.pause('resume', window)
        setClock(resetsAt + 1_000)
        await waitFor(() => stateOf(a) === 'sent', 'the continuation to be sent')
        expect(continuations(a)).toHaveLength(1)
        expect(saysItWaitsForWords(a)).toBe(0)
      },
    )

    it('Stop now where a person wrote on after the limit says nothing of a wait', async () => {
      const a = await aTurnRunsIn(limited)
      itsTurnMeetsTheLimit(a, anHour)
      await settle()
      await now.host.send(a, 'try something else', window)
      await settle()
      await now.host.pause('stopTurns', window)
      expect(stateOf(a)).toEqual({ ended: 'stopped' })
      expect(saysItWaitsForWords(a)).toBe(0)
    })

    it.each([
      ['with no reset', null, {}, 'no-reset'],
      [
        'when it needs credits bought',
        anHour,
        { creditsRequired: true as const },
        'credits-required',
      ],
      ['when its reset is more than a day away', 25 * anHour, {}, 'reset-too-far'],
    ] as const)('⛔ %s, it is not continued', async (_what, resetsIn, more, why) => {
      const a = await aTurnRunsIn(limited)
      itsTurnMeetsTheLimit(a, resetsIn, more)
      await settle()
      expect(stateOf(a)).toEqual({ ended: why })
      setClock(clock + 26 * anHour)
      await settle()
      expect(continuations(a)).toEqual([])
    })

    it('⛔ a continuation held up until a day after its cut is not handed over', async () => {
      const a = await aTurnRunsIn({ ...limited, accountAfterMs: ACCOUNT_WAIT - 50 })
      await new Promise((resolve) => setTimeout(resolve, ACCOUNT_WAIT))
      const day = 24 * anHour
      const cutAt = clock
      const resetsAt = itsTurnMeetsTheLimit(a, day - 60_000)
      await settle()
      await now.host.close(a, THE_APP_ITSELF)
      expect(stateOf(a)).toBe('pending')
      const before = now.startedAt.length
      setClock(resetsAt + 1_000)
      // Its start is made, and its account is read for a while: the day passes meanwhile.
      await waitFor(() => now.startedAt.length > before, 'its start')
      setClock(cutAt + day + 60_000)
      await waitFor(() => typeof stateOf(a) === 'object', 'the cut to end')
      await settle()
      expect(stateOf(a)).toEqual({ ended: 'reset-too-far' })
      expect(continuations(a)).toEqual([])
    })

    it('⛔ a limit read that fails at the reset holds it, and it goes once the read answers', async () => {
      const a = await aTurnRunsIn(limited)
      const resetsAt = itsTurnMeetsTheLimit(a, anHour)
      await settle()
      const read = now.store.providerLimitsSeen.bind(now.store)
      const failing = vi.spyOn(now.store, 'providerLimitsSeen').mockImplementation(() => {
        throw new Error('the disk could not be read')
      })
      setClock(resetsAt + 1_000)
      await settle()
      expect(stateOf(a)).toBe('pending')
      expect(continuations(a)).toEqual([])
      failing.mockImplementation(read)
      await waitFor(() => continuations(a).length === 1, 'the continuation')
    })

    it('⛔ a limit row that cannot be read holds it at the reset, and it goes once the row reads', async () => {
      const a = await aTurnRunsIn(limited)
      const resetsAt = itsTurnMeetsTheLimit(a, anHour)
      await settle()
      const wall = now.db
        .prepare(
          `SELECT id, payload FROM events WHERE session_id = ? AND type = 'error' AND payload LIKE '%rate-limited%'`,
        )
        .all(a) as { id: string; payload: string }[]
      expect(wall).toHaveLength(1)
      const [row] = wall
      if (row === undefined) throw new Error('no wall row')
      const torn = row.payload.slice(0, row.payload.indexOf('resets'))
      now.db.prepare('UPDATE events SET payload = ? WHERE id = ?').run(torn, row.id)
      setClock(resetsAt + 1_000)
      await settle()
      expect(stateOf(a)).toBe('pending')
      expect(continuations(a)).toEqual([])
      now.db.prepare('UPDATE events SET payload = ? WHERE id = ?').run(row.payload, row.id)
      await waitFor(() => continuations(a).length === 1, 'the continuation')
    })

    it('⛔ held words whose last wait before the handover crosses a day from the cut: not handed over, and the life started for them is stopped again', async () => {
      const a = await aTurnRunsIn(limited)
      const day = 24 * anHour
      const cutAt = clock
      const resetsAt = itsTurnMeetsTheLimit(a, day - 60_000)
      await settle()
      await now.host.close(a, THE_APP_ITSELF)
      const gate = aGate()
      now.stops.signInGate = gate
      setClock(resetsAt + 1_000)
      await waitFor(() => stateOf(a) === 'queued', 'the words to be held')
      await settle()
      expect(continuations(a)).toEqual([])
      setClock(cutAt + day + 60_000)
      gate.open()
      await waitFor(() => stateOf(a) !== 'queued', 'the held words to be settled')
      await settle()
      expect(continuations(a)).toEqual([])
      expect(stateOf(a)).toEqual({ ended: 'reset-too-far' })
      await waitFor(() => !running(now, a), 'its life to stop')
    })

    it.each(['a read of the limits that fails', 'a limit row that cannot be read'] as const)(
      '⛔ held words whose last wait before the handover ends on %s: not handed over, and the life started for them is stopped again',
      async (what) => {
        const a = await aTurnRunsIn(limited)
        const resetsAt = itsTurnMeetsTheLimit(a, anHour)
        await settle()
        await now.host.close(a, THE_APP_ITSELF)
        const gate = aGate()
        now.stops.signInGate = gate
        setClock(resetsAt + 1_000)
        await waitFor(() => stateOf(a) === 'queued', 'the words to be held')
        await settle()
        expect(continuations(a)).toEqual([])
        let restore: () => void
        if (what === 'a read of the limits that fails') {
          const failing = vi.spyOn(now.store, 'providerLimitsSeen').mockImplementation(() => {
            throw new Error('the disk could not be read')
          })
          restore = () => failing.mockRestore()
        } else {
          const [row] = now.db
            .prepare(
              `SELECT id, payload FROM events WHERE session_id = ? AND type = 'error' AND payload LIKE '%rate-limited%'`,
            )
            .all(a) as { id: string; payload: string }[]
          if (row === undefined) throw new Error('no wall row')
          const torn = row.payload.slice(0, row.payload.indexOf('resets'))
          now.db.prepare('UPDATE events SET payload = ? WHERE id = ?').run(torn, row.id)
          restore = () => {
            now.db.prepare('UPDATE events SET payload = ? WHERE id = ?').run(row.payload, row.id)
          }
        }
        gate.open()
        await waitFor(() => stateOf(a) !== 'queued', 'the held words to be settled')
        await settle()
        expect(continuations(a)).toEqual([])
        expect(stateOf(a)).toEqual({ ended: 'limited' })
        await waitFor(() => !running(now, a), 'its life to stop')
        restore()
      },
    )

    it('⛔ a limit standing with no reset at its reset time holds it, and it goes once that limit is gone', async () => {
      const a = await aTurnRunsIn(limited)
      const resetsAt = itsTurnMeetsTheLimit(a, anHour)
      await settle()
      // Another conversation's own limit line, which names no reset.
      now.store.create({
        id: 'sess_wall',
        provider: 'claude',
        cwd: root,
        approvalMode: 'ask',
        profileId: 'default',
      })
      now.store.append(
        'sess_wall',
        0,
        {
          type: 'error',
          message: 'claude is rate-limited (five_hour) — the turn may stall until it resets',
          fatal: false,
        } as TranscriptEvent,
        clock,
      )
      setClock(resetsAt + 1_000)
      await settle()
      expect(stateOf(a)).toBe('pending')
      expect(continuations(a)).toEqual([])
      now.db.prepare(`DELETE FROM events WHERE session_id = 'sess_wall'`).run()
      await waitFor(() => continuations(a).length === 1, 'the continuation')
    })

    it('⛔ newer words before the reset: no stale continuation', async () => {
      const a = await aTurnRunsIn(limited)
      const resetsAt = itsTurnMeetsTheLimit(a, anHour)
      await settle()
      await now.host.send(a, 'try something else', window)
      await settle()
      setClock(resetsAt + 1_000)
      await waitFor(() => typeof stateOf(a) === 'object', 'the cut to end')
      await settle()
      expect(stateOf(a)).toEqual({ ended: 'overtaken' })
      expect(continuations(a)).toEqual([])
    })

    it('a continuation that meets the limit again waits again once, and a third cut waits for a person', async () => {
      const a = await aTurnRunsIn(limited)
      for (let round = 1; round <= 2; round++) {
        const resetsAt = itsTurnMeetsTheLimit(a, anHour)
        await settle()
        expect(stateOf(a)).toBe('pending')
        setClock(resetsAt + 1_000)
        await waitFor(() => continuations(a).length === round, `continuation ${String(round)}`)
        await waitFor(() => stateOf(a) === 'sent', `continuation ${String(round)} sent`)
        await settle()
      }
      itsTurnMeetsTheLimit(a, anHour)
      await settle()
      expect(stateOf(a)).toEqual({ ended: 'continued-twice' })
      expect(continuations(a)).toHaveLength(2)
    })

    it('two cut by one limit are started after its reset, apart', async () => {
      const a = await aTurnRunsIn(limited)
      const { sessionId: b } = await now.host.createSession(
        { provider: 'claude', profileId: 'agent-b', approvalMode: 'auto', cwd: root },
        window,
      )
      await settle()
      await now.host.send(b, 'the other thing', window)
      await settle()
      itsTurnMeetsTheLimit(a, anHour)
      const resetsAt = itsTurnMeetsTheLimit(b, anHour)
      await settle()
      await now.host.close(a, THE_APP_ITSELF)
      await now.host.close(b, THE_APP_ITSELF)
      const before = now.startedAt.length
      setClock(resetsAt + 1_000)
      await waitFor(
        () => continuations(a).length === 1 && continuations(b).length === 1,
        'both continuations',
      )
      const [first, second] = now.startedAt.slice(before)
      expect(now.startedAt.slice(before)).toHaveLength(2)
      expect((second ?? 0) - (first ?? 0)).toBeGreaterThanOrEqual(LIMIT_GAP - 5)
    })

    it('a restart before its reset: the next launch waits for it, then continues it', async () => {
      const a = await aTurnRunsIn(limited)
      const resetsAt = itsTurnMeetsTheLimit(a, anHour)
      await settle()
      await now.host.closeAll()
      starts(clock + 60_000, limited)
      await settle()
      expect(askedFor(now, a)).toBe(0)
      expect(stateOf(a)).toBe('pending')
      setClock(resetsAt + 1_000)
      await waitFor(() => continuations(a).length === 1, 'the continuation')
      await settle()
      expect(askedFor(now, a)).toBe(1)
      expect(stateOf(a)).toBe('sent')
    })

    it('⛔ a launch more than an hour after its reset does not continue it', async () => {
      const a = await aTurnRunsIn(limited)
      const resetsAt = itsTurnMeetsTheLimit(a, anHour)
      await settle()
      await now.host.closeAll()
      starts(resetsAt + anHour + 60_000, limited)
      await settle()
      expect(askedFor(now, a)).toBe(0)
      expect(stateOf(a)).toEqual({ ended: 'too-old' })
    })
  })
})
