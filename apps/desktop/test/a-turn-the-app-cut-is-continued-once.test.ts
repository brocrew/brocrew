import {
  registerPersistedCutIdentityCases,
  registerFrozenCutAccountCases,
  type Gate,
} from './helpers/cut-account-cases'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { describe, expect, it } from 'vitest'
import { callAs } from './helpers/a-service-world'
import { aTurnTheAppCutText } from '../src/main/runtime/host-split/wakes-and-restarts'
import { turnsTheAppCutIn } from '../src/main/turns-the-app-cut-file'
import {
  installCutFixture,
  CUT,
  SOON,
  TOO_LATE,
  waitFor,
  settle,
  held,
  aGate,
  root,
  now,
  handles,
  clock,
  window,
  tick,
  setClock,
  starts,
  ledger,
  continuations,
  heldCount,
  stateOf,
  askedFor,
  running,
  theLimitIsReached,
  itsNewestLaunch,
  aTurnRunsIn,
  accountCases,
} from './helpers/a-cut-turn-fixture'

/**
 * **A turn this app's quit, or a crash, cut is continued once, on the account it ran on, at the
 * next launch** — and never twice, never on another account, never after newer work, never for a
 * turn a person stopped or that waited on a person at a crash.
 *
 * ⚑ Each life of the app is a host with its own connection over one data folder, as
 * `scheduled-jobs-across-a-crash.test.ts` makes them: a crashed life is never closed, and the next
 * one reads the same database. Accounts are fictional.
 */

/** How often a conversation says that it waits for a message after several cuts in a row. */
const saysItWaits = (id: string): number =>
  ledger(id).filter(
    (event) =>
      event.type === 'error' &&
      event.message === 'Cut off several times in a row. Send a message to go on.',
  ).length

/** The words of each turn as its provider got them, newest last. */
const said = (id: string): string[] =>
  ledger(id).flatMap((event) =>
    event.type === 'user_turn' ? [(event as { sent?: string }).sent ?? event.text] : [],
  )

describe('a turn the app cut is continued once, on the account it ran on', () => {
  installCutFixture()

  it('does not continue a cut overtaken after pre-use repair but before deferred activation', async () => {
    const conversation = await aTurnRunsIn()
    await now.host.closeAll()
    starts(SOON, {}, true, false)
    await now.host.look(conversation, window, false)
    expect(stateOf(conversation)).toBe('pending')
    now.store.append(
      conversation,
      now.store.nextOrdinal(conversation),
      { type: 'user_turn', text: 'Newer work before the deferred activation' },
      tick(),
    )
    await now.host.listConversations()
    await settle()
    expect(askedFor(now, conversation)).toBe(0)
    expect(continuations(conversation)).toEqual([])
    expect(stateOf(conversation)).toEqual({ ended: 'overtaken' })
  })

  describe('a quit over a question to the person', () => {
    const LINE = 'BroCrew was closed before you answered. Send a message to go on.'
    const NOBODY = 'Nobody said no; ask again if you still need it.'
    /** What the agent was handed after the app was opened again. */
    const told = (id: string): string =>
      ledger(id)
        .flatMap((one) => (one.type === 'user_turn' ? [one.sent ?? one.text] : []))
        .slice(1)
        .join('\n')
    const questionIn = (id: string) => {
      const row = ledger(id).find((one) => one.type === 'permission_request')
      if (row?.type !== 'permission_request') throw new Error('no question')
      return row
    }
    const saysSo = (id: string): number =>
      ledger(id).filter((one) => one.type === 'error' && one.message === LINE).length
    /** A turn that waits for the person's yes when the app is closed. */
    const closedOverAQuestion = async (
      provider: 'claude' | 'codex',
      before?: (id: string) => Promise<unknown>,
    ): Promise<string> => {
      starts(CUT - 60_000, { provider })
      const { sessionId } = await now.host.createSession(
        { provider, profileId: 'agent-a', approvalMode: 'ask', cwd: root },
        window,
      )
      await now.host.send(sessionId, 'needs a yes', window)
      await waitFor(
        () => ledger(sessionId).some((one) => one.type === 'permission_request'),
        'the question',
      )
      setClock(CUT)
      await before?.(sessionId)
      await now.host.closeAll()
      return sessionId
    }

    it.each(['claude', 'codex'] as const)(
      'opened again within an hour, the agent goes on and hears that nobody answered: %s',
      async (provider) => {
        const id = await closedOverAQuestion(provider)
        starts(SOON, { provider })
        await waitFor(() => continuations(id).length === 1, 'the continuation')
        await settle()
        expect(told(id).split(NOBODY)).toHaveLength(2)
        expect(ledger(id).some((one) => one.type === 'user_decision')).toBe(false)
        expect(saysSo(id)).toBe(0)
      },
    )

    it.each([
      ['claude', TOO_LATE],
      ['codex', TOO_LATE],
      ['claude', CUT + 14 * 24 * 60 * 60_000],
    ] as const)('opened later, one line says what to do, once: %s, %d', async (provider, at) => {
      const id = await closedOverAQuestion(provider)
      starts(at, { provider })
      await waitFor(() => saysSo(id) === 1, 'the line')
      await now.host.closeAll()
      starts(at + 60_000, { provider })
      await settle()
      expect(saysSo(id)).toBe(1)
      expect(continuations(id)).toEqual([])

      await now.host.startAndSend(id, 'go on', window)
      await waitFor(() => told(id).includes('go on'), 'the words to go in')
      expect(told(id)).toContain(NOBODY)
    })

    it.each([SOON, TOO_LATE])(
      '⛔ a Deny pressed just before is a real no: opened at %d',
      async (at) => {
        const id = await closedOverAQuestion('claude', async (one) => {
          const card = questionIn(one)
          await now.host.respondPermission(one, card.id, { outcome: 'deny' }, window)
        })
        starts(at)
        await settle()
        expect(saysSo(id)).toBe(0)
        await now.host.startAndSend(id, 'go on', window)
        await waitFor(() => told(id).includes('go on'), 'the words to go in')
        expect(told(id)).not.toContain('Nobody said no')
      },
    )

    it('⛔ a Deny its provider has not taken yet is a real no as well', async () => {
      const id = await closedOverAQuestion('claude', async (one) => {
        const card = questionIn(one)
        handles.at(-1)!.respondPermission = () => new Promise(() => {})
        void now.host.respondPermission(one, card.id, { outcome: 'deny' }, window)
      })
      starts(SOON)
      await waitFor(() => continuations(id).length === 1, 'the continuation')
      await settle()
      expect(told(id)).not.toContain('Nobody said no')
    })

    it('opened later with a message waiting, its row says what happens, not the line', async () => {
      const id = await closedOverAQuestion('claude', (one) =>
        now.host.queueMessage(one, 'Water the beds', window),
      )
      starts(TOO_LATE)
      await waitFor(() => typeof stateOf(id) === 'object', 'the cut to end')
      await settle()
      expect(saysSo(id)).toBe(0)
      await now.host.startAndSend(id, 'go on', window)
      await waitFor(() => told(id).includes('Water the beds'), 'what waited to go in')
      expect(told(id).split(NOBODY)).toHaveLength(2)
    })

    it('a question its provider asked, beside one of its own: only the first is asked again', async () => {
      const id = await aTurnRunsIn()
      void handles.at(-1)!.simulateUserInput('Which bread?', ['Rye', 'Wheat'])
      await waitFor(
        () => ledger(id).some((one) => one.type === 'user_input_request'),
        'the question',
      )
      const own = { who_answers: 'a-person', question: 'Which bed first?' }
      await callAs(now.host, id, 'ask_question', own)
      await now.host.closeAll()
      starts(SOON)
      await waitFor(() => continuations(id).length === 1, 'the continuation')
      await settle()
      expect(told(id)).toContain('waiting for an answer. Nobody said no; ask again')
      expect(told(id)).toContain('Don’t repeat what you asked with ask_question.')
    })

    it('⛔ a question of its own that stays open under Waiting on you is not called unanswered', async () => {
      const id = await aTurnRunsIn()
      const own = { who_answers: 'a-person', question: 'Which bed first?' }
      await callAs(now.host, id, 'ask_question', own)
      await now.host.closeAll()
      starts(SOON)
      await waitFor(() => continuations(id).length === 1, 'the continuation')
      await settle()
      expect(told(id)).not.toContain('The app closed while')
      expect(saysSo(id)).toBe(0)
    })

    it.each([
      ['stopTurns', 'over a question'],
      ['endProcesses', 'over a question'],
      ['stopTurns', 'at work'],
    ] as const)('⛔ %s before it goes on, closed %s: it stays stopped', async (act, how) => {
      const id = how === 'at work' ? await aTurnRunsIn() : await closedOverAQuestion('claude')
      if (how === 'at work') await now.host.closeAll()
      starts(SOON)
      await now.host.pause('pause', window)
      await now.host.pause(act, window)
      await now.host.pause('resume', window)
      await settle()
      expect(stateOf(id)).toEqual({ ended: 'stopped' })
      expect(continuations(id)).toEqual([])
      expect(saysSo(id)).toBe(0)
      expect(ledger(id)).toContainEqual(
        expect.objectContaining({ message: 'Send a message to carry on.' }),
      )
    })

    it('⛔ says and does nothing where the person stopped the agent before', async () => {
      const id = await closedOverAQuestion('claude', (one) => now.host.interrupt(one, window))
      starts(SOON)
      await settle()
      await now.host.closeAll()
      starts(TOO_LATE)
      await settle()
      expect(continuations(id)).toEqual([])
      expect(saysSo(id)).toBe(0)
    })

    it('a running turn that asked nothing gets no such line later', async () => {
      const id = await aTurnRunsIn()
      await now.host.closeAll()
      starts(TOO_LATE)
      await waitFor(() => typeof stateOf(id) === 'object', 'the cut to end')
      await settle()
      expect(saysSo(id)).toBe(0)
    })
  })

  describe('a quit that cut a running turn', () => {
    registerPersistedCutIdentityCases(accountCases)

    it.each([false, true])(
      'the next launch continues it once, on the same account, saying when the app restarted (deferred %s)',
      async (deferred) => {
        const a = await aTurnRunsIn()
        await now.host.closeAll()
        expect(stateOf(a)).toBe('pending')

        starts(SOON, {}, deferred)
        await waitFor(() => continuations(a).length === 1, 'the continuation')
        await settle()
        expect(askedFor(now, a)).toBe(1)
        expect(continuations(a)).toEqual([aTurnTheAppCutText('quit', CUT, clock, 'claude')])
        expect(stateOf(a)).toBe('sent')

        // ⛔ …and once: a further launch does nothing more.
        await now.host.closeAll()
        starts(SOON + 60_000, {}, deferred)
        await settle()
        expect(askedFor(now, a)).toBe(0)
        expect(continuations(a)).toHaveLength(1)
      },
    )

    it.each(['a person', 'an agent'] as const)(
      'with a message of %s waiting, that turn says once that the quit cut the last one',
      async (who) => {
        const a = await aTurnRunsIn()
        if (who === 'a person') await now.host.queueMessage(a, 'Water the beds', window)
        else await callAs(now.host, a, 'message_agent', { agent: a, text: 'Water the beds' })
        await settle()
        await now.host.closeAll()
        starts(SOON)
        await waitFor(() => said(a).some((one) => one.includes('Water the beds')), 'the message')
        await settle()
        const cut = aTurnTheAppCutText('quit', CUT, clock, 'claude')
        expect(said(a).filter((one) => one.includes(cut))).toEqual([
          expect.stringContaining('Water the beds'),
        ])
        expect(
          ledger(a)
            .filter((event) => event.type === 'user_turn')
            .at(-1),
        ).toMatchObject({
          text: 'Water the beds',
        })
        expect(continuations(a)).toEqual([])
        await now.host.send(a, 'thanks', window)
        await waitFor(() => said(a).at(-1)!.includes('thanks'), 'the turn after it')
        expect(said(a).at(-1)).not.toContain('during your turn')
      },
    )

    it.each(['quit', 'crash'] as const)(
      'a person who writes before the continuation after a %s has the agent told in that turn',
      async (how) => {
        const a = await aTurnRunsIn()
        if (how === 'quit') await now.host.closeAll()
        starts(SOON, { account: 'never' })
        await now.host.startAndSend(a, 'where were we?', window)
        await waitFor(() => said(a).at(-1)!.includes('where were we?'), 'the words')
        await waitFor(() => typeof stateOf(a) === 'object', 'the cut to end')
        expect(said(a).at(-1)).toContain('during your turn')
        expect(continuations(a)).toEqual([])
      },
    )

    it('⛔ a conversation a person closed before its continuation went is not told to go on', async () => {
      const a = await aTurnRunsIn()
      await now.host.closeAll()
      const gate = aGate()
      starts(SOON, { signInGate: gate })
      await waitFor(() => stateOf(a) === 'queued', 'the words to be held')
      await now.host.close(a, window)
      gate.open()
      await waitFor(() => typeof stateOf(a) === 'object', 'the cut to end')
      expect(stateOf(a)).toEqual({ ended: 'stopped' })
      await now.host.startAndSend(a, 'something else', window)
      await waitFor(() => said(a).at(-1)!.includes('something else'), 'the new words')
      expect(said(a).at(-1)).not.toContain('during your turn')
    })

    it('an idle conversation at the quit has no cut', async () => {
      starts(CUT - 60_000)
      const { sessionId } = await now.host.createSession(
        { provider: 'claude', profileId: 'agent-a', approvalMode: 'auto', cwd: root },
        window,
      )
      await now.host.send(sessionId, 'quick one', window)
      await settle()
      await now.host.closeAll()
      expect(stateOf(sessionId)).toBeUndefined()
      starts(SOON)
      await settle()
      expect(askedFor(now, sessionId)).toBe(0)
    })

    it('⛔ more than an hour later, it is not continued', async () => {
      const a = await aTurnRunsIn()
      await now.host.closeAll()
      starts(TOO_LATE)
      await settle()
      expect(askedFor(now, a)).toBe(0)
      expect(stateOf(a)).toEqual({ ended: 'too-old' })
    })

    it.each([false, true])(
      '⛔ on another account, it is not continued, and the life started for it is stopped again (deferred %s)',
      async (deferred) => {
        const a = await aTurnRunsIn()
        await now.host.closeAll()
        starts(SOON, { account: 'bea' }, deferred)
        await waitFor(() => typeof stateOf(a) === 'object', 'the cut to end')
        await settle()
        expect(askedFor(now, a)).toBe(1)
        expect(continuations(a)).toEqual([])
        expect(heldCount(a)).toBe(0)
        expect(stateOf(a)).toEqual({ ended: 'not-same-account' })
        expect(running(now, a)).toBe(false)
      },
    )

    it('⛔ with an account that does not answer in time, it is not continued and not tried again', async () => {
      const a = await aTurnRunsIn()
      await now.host.closeAll()
      starts(SOON, { account: 'never' })
      await waitFor(() => typeof stateOf(a) === 'object', 'the cut to end')
      await settle()
      expect(continuations(a)).toEqual([])
      expect(stateOf(a)).toEqual({ ended: 'account-not-known' })
      await now.host.closeAll()
      starts(SOON + 60_000)
      await settle()
      expect(askedFor(now, a)).toBe(0)
    })

    it('⛔ a turn that went in before the next launch that continues anything: no stale continuation', async () => {
      const a = await aTurnRunsIn()
      await now.host.closeAll()
      // A life that continues nothing, in which a person writes and the turn ends.
      starts(SOON, { nobodyListens: true })
      const sent = await now.host.startAndSend(a, 'where were we?', window)
      expect('notSent' in sent, JSON.stringify(sent)).toBe(false)
      await settle()
      await now.host.closeAll()
      expect(stateOf(a)).toBe('pending')
      starts(SOON + 60_000)
      await waitFor(() => typeof stateOf(a) === 'object', 'the cut to end')
      await settle()
      expect(askedFor(now, a)).toBe(0)
      expect(continuations(a)).toEqual([])
      expect(stateOf(a)).toEqual({ ended: 'overtaken' })
    })

    it('⛔ a quit while the continuation is being handed over: never sent again, and no start for it', async () => {
      const a = await aTurnRunsIn()
      await now.host.closeAll()
      const taken = held('the words are never taken')
      starts(SOON, { beforeTheWordsAreTaken: taken })
      await waitFor(() => stateOf(a) === 'queued', 'the words to be held')
      await settle()
      await now.host.closeAll()
      expect(stateOf(a)).toEqual({ ended: 'handover-uncertain' })
      starts(SOON + 60_000)
      await settle()
      expect(askedFor(now, a)).toBe(0)
      expect(continuations(a)).toEqual([])
    })

    it('⛔ a person who writes first takes the conversation: no stale continuation follows', async () => {
      const a = await aTurnRunsIn()
      await now.host.closeAll()
      starts(SOON, { account: 'never' })
      const sent = await now.host.startAndSend(a, 'where were we?', window)
      expect('notSent' in sent, JSON.stringify(sent)).toBe(false)
      await waitFor(() => typeof stateOf(a) === 'object', 'the cut to end')
      await settle()
      expect(continuations(a)).toEqual([])
      expect(stateOf(a)).toEqual({ ended: 'overtaken' })
    })
  })

  describe('a quit cut short', () => {
    it('the turns it was cutting, kept before the first close, are continued with the quit’s words', async () => {
      const a = await aTurnRunsIn()
      const host = now.host
      // The quit keeps what it is about to cut, then dies before any close.
      host['restartCuts'].keepTheTurnsTheQuitCuts(host['quitRecord']['whatTheQuitCloses']())
      expect(stateOf(a)).toBe('pending')
      starts(SOON)
      await waitFor(() => continuations(a).length === 1, 'the continuation')
      expect(continuations(a)).toEqual([aTurnTheAppCutText('quit', CUT, clock, 'claude')])
    })
  })

  describe('the account, frozen to the life', () => {
    registerFrozenCutAccountCases(accountCases)

    it('a cut made where no account was named is continued where none is named either', async () => {
      const a = await aTurnRunsIn({ account: 'none', tag: 'key-a' })
      await now.host.closeAll()
      starts(SOON, { account: 'none', tag: 'key-b' })
      await waitFor(() => continuations(a).length === 1, 'the continuation')
      await settle()
      expect(askedFor(now, a)).toBe(1)
      expect(stateOf(a)).toBe('sent')
    })

    it('every lane running at the quit is continued once at the next launch: Claude naming no account, and Codex ended without the app’s word', async () => {
      const where = { account: 'none', tag: 'native-account:fictional-a' } as const
      const lane = async (provider: 'claude' | 'codex'): Promise<string> => {
        const { sessionId } = await now.host.createSession(
          { provider, profileId: 'agent-a', approvalMode: 'auto', cwd: root },
          window,
        )
        await settle()
        await now.host.send(sessionId, 'build the thing', window)
        await settle()
        return sessionId
      }
      const claudeA = await aTurnRunsIn(where)
      const claudeB = await lane('claude')
      const codexWithoutTheWord = await lane('codex')
      const codexWithTheWord = await lane('codex')
      const lanes = [claudeA, claudeB, codexWithoutTheWord, codexWithTheWord]
      await now.host.closeAll()
      expect(lanes.map((id) => stateOf(id))).toEqual(lanes.map(() => 'pending'))
      // The Codex provider ended this turn itself as interrupted, as the app's close leaves it.
      now.db
        .prepare(
          `UPDATE events SET payload = json_remove(payload, '$.wordOf')
           WHERE session_id = ? AND type = 'turn' AND json_extract(payload, '$.state') = 'interrupted'`,
        )
        .run(codexWithoutTheWord)
      starts(SOON, where)
      await waitFor(() => lanes.every((id) => continuations(id).length === 1), 'every continuation')
      await settle()
      expect(lanes.map((id) => askedFor(now, id))).toEqual(lanes.map(() => 1))
      expect(lanes.map((id) => stateOf(id))).toEqual(lanes.map(() => 'sent'))
    })

    describe('⛔ a reading that failed is not a provider that names no account', () => {
      const failures = ['never', 'broken'] as const
      const named = ['none', 'ada'] as const

      it.each(failures.flatMap((failing) => named.map((launch) => [failing, launch] as const)))(
        'the quit’s own reading %s, the launch naming %s: not continued',
        async (failing, launch) => {
          const a = await aTurnRunsIn({ account: failing })
          await now.host.closeAll()
          starts(SOON, { account: launch })
          await waitFor(() => typeof stateOf(a) === 'object', 'the cut to end')
          await settle()
          expect(continuations(a)).toEqual([])
          expect(stateOf(a)).toEqual({ ended: 'account-not-known' })
        },
      )

      it.each(failures)(
        'a cut made where none was named, the launch’s reading %s: not continued',
        async (failing) => {
          const a = await aTurnRunsIn({ account: 'none' })
          await now.host.closeAll()
          starts(SOON, { account: failing })
          await waitFor(() => typeof stateOf(a) === 'object', 'the cut to end')
          await settle()
          expect(continuations(a)).toEqual([])
          expect(stateOf(a)).toEqual({ ended: 'account-not-known' })
        },
      )

      it('a crash cannot tell a life that named none from one whose reading failed: not continued', async () => {
        const a = await aTurnRunsIn({ account: 'none' })
        starts(SOON, { account: 'none' })
        await waitFor(() => typeof stateOf(a) === 'object', 'the cut to end')
        await settle()
        expect(continuations(a)).toEqual([])
        expect(stateOf(a)).toEqual({ ended: 'account-not-known' })
      })
    })

    it('a quit turn whose provider ended it as interrupted without the app’s word is continued', async () => {
      const a = await aTurnRunsIn()
      await now.host.closeAll()
      now.db
        .prepare(
          `UPDATE events SET payload = json_remove(payload, '$.wordOf')
           WHERE session_id = ? AND type = 'turn' AND json_extract(payload, '$.state') = 'interrupted'`,
        )
        .run(a)
      starts(SOON)
      await waitFor(() => continuations(a).length === 1, 'the continuation')
      await settle()
      expect(stateOf(a)).toBe('sent')
    })

    it('⛔ a crash in a life whose account was never known does not take an earlier life’s', async () => {
      // The first life's account is known, and its turn ends.
      starts(CUT - 120_000)
      const { sessionId: a } = await now.host.createSession(
        { provider: 'claude', profileId: 'agent-a', approvalMode: 'auto', cwd: root },
        window,
      )
      await now.host.send(a, 'quick one', window)
      await settle()
      await now.host.closeAll()
      // The next life never learns its account, and crashes in a turn.
      starts(CUT - 60_000, { account: 'never', turnsStayOpen: true })
      const sent = await now.host.startAndSend(a, 'build the thing', window)
      expect('notSent' in sent, JSON.stringify(sent)).toBe(false)
      await settle()
      starts(SOON)
      await waitFor(() => typeof stateOf(a) === 'object', 'the cut to end')
      await settle()
      expect(continuations(a)).toEqual([])
      expect(stateOf(a)).toEqual({ ended: 'account-not-known' })
    })

    /** A first life on Ada whose turn ends, then a quit: its account is kept for the conversation. */
    const aFirstLifeOnAda = async (): Promise<string> => {
      starts(CUT - 120_000)
      const { sessionId } = await now.host.createSession(
        { provider: 'claude', profileId: 'agent-a', approvalMode: 'auto', cwd: root },
        window,
      )
      await now.host.send(sessionId, 'quick one', window)
      await settle()
      await now.host.closeAll()
      return sessionId
    }

    it('⛔ a crash after the earlier life’s account could not be let go does not take it', async () => {
      const a = await aFirstLifeOnAda()
      expect(turnsTheAppCutIn(now.db).read().lives[a]).toBeDefined()
      // Nothing can be written in this life, and its account is never learned; it crashes in a turn.
      starts(CUT - 60_000, { account: 'never', turnsStayOpen: true, cutsCannotBeKept: true })
      const sent = await now.host.startAndSend(a, 'build the thing', window)
      expect('notSent' in sent, JSON.stringify(sent)).toBe(false)
      await settle()
      // The next launch can write again, on the first life's account.
      starts(SOON)
      await waitFor(() => typeof stateOf(a) === 'object', 'the cut to end')
      await settle()
      expect(continuations(a)).toEqual([])
      expect(stateOf(a)).toEqual({ ended: 'account-not-known' })
    })

    it('⛔ an earlier life’s account kept with the very moment the crashed life began does not bind it', async () => {
      const a = await aFirstLifeOnAda()
      const earlier = turnsTheAppCutIn(now.db).read().lives[a]
      if (earlier === undefined) throw new Error('the first life kept no account')
      starts(CUT - 60_000, { account: 'never', turnsStayOpen: true })
      const sent = await now.host.startAndSend(a, 'build the thing', window)
      expect('notSent' in sent, JSON.stringify(sent)).toBe(false)
      await settle()
      const since = (
        now.host as unknown as { slots: Map<string, { session: { lifeSince: number } }> }
      ).slots.get(a)?.session.lifeSince
      if (since === undefined) throw new Error('the second life is not running')
      const kept = turnsTheAppCutIn(now.db).read()
      turnsTheAppCutIn(now.db).write({
        ...kept,
        lives: { ...kept.lives, [a]: { ...earlier, since } },
      })
      starts(SOON)
      await waitFor(() => typeof stateOf(a) === 'object', 'the cut to end')
      await settle()
      expect(continuations(a)).toEqual([])
      expect(stateOf(a)).toEqual({ ended: 'account-not-known' })
    })

    it('an account its provider names only after the life’s launch row is kept for that life, and a crash is continued on it', async () => {
      const a = await aTurnRunsIn({ accountAfterMs: 120 })
      await waitFor(
        () => turnsTheAppCutIn(now.db).read().lives[a] !== undefined,
        'the account to be kept',
      )
      expect(turnsTheAppCutIn(now.db).read().lives[a]?.launched).toBe(itsNewestLaunch(a))
      starts(SOON, { accountAfterMs: 120 })
      await waitFor(() => continuations(a).length === 1, 'the continuation')
      await settle()
      expect(stateOf(a)).toBe('sent')
    })

    it('…and so in a reopened life', async () => {
      const a = await aFirstLifeOnAda()
      starts(CUT - 60_000, { turnsStayOpen: true, accountAfterMs: 120 })
      const sent = await now.host.startAndSend(a, 'build the thing', window)
      expect('notSent' in sent, JSON.stringify(sent)).toBe(false)
      await waitFor(
        () => turnsTheAppCutIn(now.db).read().lives[a]?.launched === itsNewestLaunch(a),
        'the reopened life’s account to be kept',
      )
      starts(SOON, { accountAfterMs: 120 })
      await waitFor(() => continuations(a).length === 1, 'the continuation')
      await settle()
      expect(stateOf(a)).toBe('sent')
    })

    it('a crash in a reopened life is continued on that life’s own account', async () => {
      const a = await aFirstLifeOnAda()
      starts(CUT - 60_000, { turnsStayOpen: true })
      const sent = await now.host.startAndSend(a, 'build the thing', window)
      expect('notSent' in sent, JSON.stringify(sent)).toBe(false)
      await settle()
      expect(turnsTheAppCutIn(now.db).read().lives[a]?.launched).toBe(itsNewestLaunch(a))
      starts(SOON)
      await waitFor(() => continuations(a).length === 1, 'the continuation')
      await settle()
      expect(askedFor(now, a)).toBe(1)
      expect(stateOf(a)).toBe('sent')
    })

    it('⛔ an account named by its email and one named by its launch credential are not compared, and stop no other cut', async () => {
      const a = await aTurnRunsIn()
      const { sessionId: b } = await now.host.createSession(
        { provider: 'claude', profileId: 'agent-a', approvalMode: 'auto', cwd: root },
        window,
      )
      await settle()
      await now.host.send(b, 'the other thing', window)
      await settle()
      await now.host.closeAll()
      // The next life's account read names no email: only its launch credential's tag is known.
      starts(SOON, { account: 'none', tag: 'key-a' })
      await waitFor(
        () => typeof stateOf(a) === 'object' && typeof stateOf(b) === 'object',
        'both cuts to end',
      )
      await settle()
      expect(stateOf(a)).toEqual({ ended: 'account-not-known' })
      expect(stateOf(b)).toEqual({ ended: 'account-not-known' })
      expect(now.asked).toHaveLength(2)
      expect(continuations(a)).toEqual([])
      expect(continuations(b)).toEqual([])
    })

    it('⛔ once another account is found, no other cut of that provider and profile is continued', async () => {
      const a = await aTurnRunsIn()
      const { sessionId: b } = await now.host.createSession(
        { provider: 'claude', profileId: 'agent-a', approvalMode: 'auto', cwd: root },
        window,
      )
      await settle()
      await now.host.send(b, 'the other thing', window)
      await settle()
      await now.host.closeAll()
      starts(SOON, { account: 'bea' })
      await waitFor(
        () => typeof stateOf(a) === 'object' && typeof stateOf(b) === 'object',
        'both cuts to end',
      )
      await settle()
      expect([stateOf(a), stateOf(b)]).toContainEqual({ ended: 'not-same-account' })
      expect([stateOf(a), stateOf(b)]).toContainEqual({ ended: 'not-same-account-cohort' })
      expect(now.asked).toHaveLength(1)
    })
  })

  describe('a crash that cut a running turn', () => {
    it('the next launch continues it once, naming the last thing the app recorded', async () => {
      const a = await aTurnRunsIn()
      const lastAt = (
        now.db.prepare('SELECT max(created_at) AS at FROM events WHERE session_id = ?').get(a) as {
          at: number
        }
      ).at
      starts(SOON)
      await waitFor(() => continuations(a).length === 1, 'the continuation')
      await settle()
      expect(continuations(a)).toEqual([aTurnTheAppCutText('crash', lastAt, clock, 'claude')])
      expect(stateOf(a)).toBe('sent')
    })

    it('⛔ a turn a person stopped is not a cut', async () => {
      const a = await aTurnRunsIn()
      await now.host.interrupt(a, window)
      await settle()
      starts(SOON)
      await settle()
      expect(continuations(a)).toEqual([])
    })

    it('⛔ a turn a person cancelled from its card is not a cut', async () => {
      const a = await aTurnRunsIn()
      now.store.append(
        a,
        now.store.nextOrdinal(a),
        { type: 'user_decision', requestId: 'req_1', outcome: 'cancel' } as TranscriptEvent,
        CUT,
      )
      starts(SOON)
      await waitFor(() => typeof stateOf(a) === 'object', 'the cut to end')
      await settle()
      expect(askedFor(now, a)).toBe(0)
      expect(stateOf(a)).toEqual({ ended: 'not-cut' })
      await now.host.startAndSend(a, 'something else', window)
      await waitFor(() => said(a).at(-1)!.includes('something else'), 'the new words')
      expect(said(a).at(-1)).not.toContain('during your turn')
    })

    it('⛔ a turn waiting on a person is not continued, though the repair cleared its block', async () => {
      starts(CUT - 60_000)
      const { sessionId } = await now.host.createSession(
        { provider: 'claude', profileId: 'agent-a', approvalMode: 'ask', cwd: root },
        window,
      )
      await now.host.send(sessionId, 'needs a yes', window)
      await settle()
      starts(SOON)
      await settle()
      expect(askedFor(now, sessionId)).toBe(0)
      expect(stateOf(sessionId)).toEqual({ ended: 'blocked' })
    })

    it('a continuation that is cut again is continued once more, and a third cut waits for a person', async () => {
      const a = await aTurnRunsIn()
      starts(SOON, { turnsStayOpen: true })
      await waitFor(() => continuations(a).length === 1, 'the first continuation')
      await settle()
      starts(SOON + 5 * 60_000, { turnsStayOpen: true })
      await waitFor(() => continuations(a).length === 2, 'the second continuation')
      await settle()
      starts(SOON + 10 * 60_000)
      await settle()
      expect(askedFor(now, a)).toBe(0)
      expect(continuations(a)).toHaveLength(2)
      expect(stateOf(a)).toEqual({ ended: 'continued-twice' })
      expect(saysItWaits(a)).toBe(1)
      const waiting = async () => {
        const { workReconciler } = now.host as unknown as {
          workReconciler: { run(): Promise<void> }
        }
        await workReconciler.run()
        return now.host.workIncidentsForAPerson().rows.map(({ kind, cause }) => [kind, cause])
      }
      expect(await waiting()).toEqual([['recovery-declined', 'cut_off_in_a_row']])
      // A build that doesn't know this cause refuses a record that names it.
      const kept = ledger(a).filter(({ type }) => type === 'work_reconciliation')
      expect(kept.at(-1)).toMatchObject({ cause: 'app_restarted', inARow: true })
      expect(JSON.stringify(ledger(a))).not.toContain('cut_off_in_a_row')
      // Said once, not at every start after it, and what a person writes lets it go on.
      starts(SOON + 15 * 60_000)
      await settle()
      expect(saysItWaits(a)).toBe(1)
      await now.host.startAndSend(a, 'go on', window)
      await waitFor(() => said(a).at(-1)!.includes('go on'), 'the words')
      expect(saysItWaits(a)).toBe(1)
      expect((await waiting()).flat()).not.toContain('cut_off_in_a_row')
    })

    it.each([
      ['a message waiting', 'Water the beds'],
      ['background work it stopped', 'stopped your background work'],
      ['a job of its own due', ''],
    ])(
      '⛔ a third cut with %s: the app starts it, so it says nothing of waiting',
      async (what, reads) => {
        const a = await aTurnRunsIn()
        for (const minutes of [0, 5]) {
          await now.host.closeAll()
          starts(SOON + minutes * 60_000, { turnsStayOpen: true })
          await waitFor(() => continuations(a).length === (minutes === 0 ? 1 : 2), 'going on')
          await settle()
          expect(saysItWaits(a)).toBe(0)
        }
        if (what === 'a message waiting') await now.host.queueMessage(a, reads, window)
        await now.host.closeAll()
        const add = (event: object): void =>
          now.store.append(a, now.store.nextOrdinal(a), event as TranscriptEvent, clock)
        if (what === 'background work it stopped')
          add({ type: 'background_work', running: [{ id: 't0', description: 'A test' }] })
        if (what === 'a job of its own due') {
          const job = { id: 'j1', schedule: '*/5 * * * *', recurring: true, prompt: 'look' }
          add({ type: 'scheduled_work', jobs: [job], source: 'hook/Stop' })
        }
        starts(SOON + 20 * 60_000)
        await waitFor(() => running(now, a), 'the app to start it')
        if (reads !== '') await waitFor(() => said(a).at(-1)!.includes(reads), 'its words')
        await settle()
        expect(stateOf(a)).toEqual({ ended: 'continued-twice' })
        expect(saysItWaits(a)).toBe(0)
      },
    )

    it('⛔ a start kept as begun, then a crash before its provider is up: never started again', async () => {
      const a = await aTurnRunsIn()
      const up = held('the provider never comes up')
      starts(SOON, { beforeTheProviderIsUp: up })
      await waitFor(() => stateOf(a) === 'starting', 'the start to be kept as begun')
      starts(SOON + 60_000)
      await settle()
      expect(askedFor(now, a)).toBe(0)
      expect(stateOf(a)).toEqual({ ended: 'start-uncertain' })
      expect(continuations(a)).toEqual([])
    })

    it('⛔ words held, then a crash before they are taken: never sent again', async () => {
      const a = await aTurnRunsIn()
      const taken = held('the words are never taken')
      starts(SOON, { beforeTheWordsAreTaken: taken })
      await waitFor(() => stateOf(a) === 'queued', 'the words to be held')
      await settle()
      starts(SOON + 60_000)
      await settle()
      expect(askedFor(now, a)).toBe(0)
      expect(stateOf(a)).toEqual({ ended: 'handover-uncertain' })
      expect(continuations(a)).toEqual([])
    })

    it('⛔ when the cut cannot be kept, nothing is continued', async () => {
      const a = await aTurnRunsIn()
      starts(SOON, { cutsCannotBeKept: true })
      await settle()
      expect(askedFor(now, a)).toBe(0)
      expect(continuations(a)).toEqual([])
    })
  })

  describe('the last check, after the last wait before the handover', () => {
    /** A cut whose continuation is held, and whose handover waits on its sign-in check. */
    const aContinuationWaitsAtTheGate = async (): Promise<{ a: string; gate: Gate }> => {
      const a = await aTurnRunsIn()
      await now.host.closeAll()
      const gate = aGate()
      starts(SOON, { signInGate: gate })
      await waitFor(() => stateOf(a) === 'queued', 'the words to be held')
      await settle()
      expect(continuations(a)).toEqual([])
      return { a, gate }
    }

    it('with nothing newer, it goes once the wait ends', async () => {
      const { a, gate } = await aContinuationWaitsAtTheGate()
      gate.open()
      await waitFor(() => continuations(a).length === 1, 'the continuation')
      await settle()
      expect(stateOf(a)).toBe('sent')
    })

    it('⛔ a turn its provider ran by itself during that wait: the continuation ends unsent', async () => {
      const { a, gate } = await aContinuationWaitsAtTheGate()
      const handle = handles.at(-1)
      if (handle === undefined) throw new Error('the woken life has no handle')
      const machine = (
        handle as unknown as {
          machine: { noteProviderWork(): void; completeTurn(state: 'completed'): void }
        }
      ).machine
      machine.noteProviderWork()
      await waitFor(() => ledger(a).some((event) => event.type === 'provider_turn'), 'its turn')
      machine.completeTurn('completed')
      await settle()
      gate.open()
      // Settled either way, sent or ended, so the state below is what is asserted.
      await waitFor(() => stateOf(a) !== 'queued', 'the held words to be settled')
      await settle()
      expect(continuations(a)).toEqual([])
      expect(stateOf(a)).toEqual({ ended: 'overtaken' })
    })

    it('⛔ a usage limit reached during that wait: the continuation ends unsent, and the life started for it is stopped again', async () => {
      const { a, gate } = await aContinuationWaitsAtTheGate()
      theLimitIsReached()
      gate.open()
      // Settled either way, sent or ended, so the state below is what is asserted.
      await waitFor(() => stateOf(a) !== 'queued', 'the held words to be settled')
      await settle()
      expect(continuations(a)).toEqual([])
      expect(stateOf(a)).toEqual({ ended: 'limited' })
      await waitFor(() => !running(now, a), 'its life to stop')
    })

    it('⛔ what else waited in the same batch still goes when the continuation is dropped', async () => {
      const a = await aTurnRunsIn()
      await now.host.closeAll()
      now.store.append(
        a,
        now.store.nextOrdinal(a),
        {
          type: 'background_work',
          running: [{ id: 't0', description: 'Run the full live test' }],
          source: 'test',
        } as unknown as TranscriptEvent,
        CUT - 5_000,
      )
      const gate = aGate()
      starts(SOON, { signInGate: gate })
      await waitFor(() => stateOf(a) === 'queued', 'the words to be held')
      await settle()
      const handle = handles.at(-1)
      if (handle === undefined) throw new Error('the woken life has no handle')
      const machine = (
        handle as unknown as {
          machine: { noteProviderWork(): void; completeTurn(state: 'completed'): void }
        }
      ).machine
      machine.noteProviderWork()
      await waitFor(() => ledger(a).some((event) => event.type === 'provider_turn'), 'its turn')
      machine.completeTurn('completed')
      await settle()
      gate.open()
      // Settled either way, sent or ended, so the state below is what is asserted.
      await waitFor(() => stateOf(a) !== 'queued', 'the held words to be settled')
      await waitFor(
        () =>
          ledger(a).some(
            (event) =>
              event.type === 'user_turn' &&
              (event as { text: string }).text.includes('stopped your background work'),
          ),
        'the background notice to go',
      )
      expect(continuations(a)).toEqual([])
      expect(stateOf(a)).toEqual({ ended: 'overtaken' })
    })

    it('⛔ a usage limit already standing at the launch: no words are held, and its life is stopped again', async () => {
      const a = await aTurnRunsIn()
      await now.host.closeAll()
      starts(SOON)
      theLimitIsReached()
      await waitFor(() => typeof stateOf(a) === 'object', 'the cut to end')
      await settle()
      expect(heldCount(a)).toBe(0)
      expect(stateOf(a)).toEqual({ ended: 'limited' })
      expect(running(now, a)).toBe(false)
    })
  })
})
