import { join } from 'node:path'
import type { SessionAccount } from '@brobot2/runtime'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { prepareOnTheLogin } from '../src/main/connections/claude/subscription'
import type { ProviderAuthOps } from '../src/main/connections/homes'
import { SEND_A_MESSAGE_TO_CARRY_ON } from '../src/main/error-presentation'
import { noWordsSinceAPersonsStop } from '../src/main/runtime/host-split/reconciliation-notices'
import type { SessionSlot } from '../src/main/runtime/host-split/session-slot'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { pauseKeptIn } from '../src/main/update-settings'
import { THE_APP_ITSELF } from './helpers/giver-notice-host'
import { callAs } from './helpers/call-tool'
import { pollUntil, settle } from './helpers/test-timing'
import { whatItHeard } from './helpers/what-an-assistant-heard'
import { type ClaudeLaunch, GOES_ON, refused, scriptedClaude } from './lib/a-window-over-a-host'
import { fixtureLaunches, RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'
import { sdkInit, sdkResult, sdkSays } from './lib/scripted-claude-query'

const ONE = { email: 'one', organization: 'first' }
const ANOTHER = { email: 'another', organization: 'first' }
const WAITED = 'Water the beds'

/**
 * Another program replaces the login under a running turn. The token says nothing of its account,
 * so Claude Code is asked, and the cut turn goes on unless it names another one.
 */
describe('a Claude turn cut by a login replaced elsewhere', () => {
  const scratch = hostsOverAScratchDatabase('brobot2-replaced-login-')
  const person = new RecordingSink('webContents:1')
  const until = (holds: () => boolean, what: string) => pollUntil(holds, what, { intervalMs: 5 })
  let host: RuntimeHost
  let store: SessionStore
  let login: string
  /** What Claude Code answers while each login is the current one; nothing for the others. */
  let accounts: Record<string, SessionAccount | undefined>
  let answering: Promise<unknown>
  let asked: string[]
  let renewals: number
  let launches: ClaudeLaunch[]
  let whileStarting: () => void
  let clock: () => number

  beforeEach(() => {
    store = scratch.store
    login = 'first login'
    accounts = {}
    answering = Promise.resolve()
    asked = []
    renewals = 0
    launches = []
    whileStarting = () => {}
    clock = Date.now
    opensTheApp()
  })

  function opensTheApp(idleStopAfterMs?: number): void {
    host = scratch.host({
      ...fixtureLaunches(() => scratch.dir),
      store,
      now: () => clock(),
      startGapMs: 5,
      pause: pauseKeptIn(scratch.dir),
      ...(idleStopAfterMs === undefined ? {} : { idleStopAfterMs }),
      createRuntime: () =>
        scriptedClaude(
          launches,
          new Set(['provider-1']),
          () => login,
          async () => login,
        ),
      prepareProviderHome: () => {
        whileStarting()
        return scratch.dir
      },
      loginRenewal: () => ({
        launchLabel: 'a renewal',
        renew: async () => 'not-needed',
        renewRejected: async () => {
          renewals++
          return 'not-renewed'
        },
        prepare: prepareOnTheLogin,
      }),
      providerAuth: {
        check: async () => ({ state: 'usable', login: 'account', expiresAt: null }),
        whoseLogin: async () => {
          asked.push(login)
          const named = accounts[login] ?? null
          await answering
          return named
        },
      } as unknown as ProviderAuthOps,
    })
    // Its background look at the model list would count as a launch.
    vi.spyOn(host, 'afterALaunch').mockResolvedValue(undefined)
  }

  const eventsOf = (id: string) => store.events(id).map((entry) => entry.event)
  const stopsIn = (id: string) => eventsOf(id).filter((event) => event.type === 'work_interrupted')
  const askedToSendAMessage = (id: string) =>
    eventsOf(id).filter(
      (event) => event.type === 'error' && event.message === SEND_A_MESSAGE_TO_CARRY_ON,
    )
  const failures = (id: string) =>
    eventsOf(id).filter((event) => event.type === 'turn' && event.state === 'failed')
  const saysItWasCut = ({ fq }: ClaudeLaunch) => JSON.stringify(fq.sent).includes('was cut off at')
  const isBeingDecided = (id: string) =>
    (
      host as unknown as { aReopenIsBeingDecidedFor: Map<string, number> }
    ).aReopenIsBeingDecidedFor.has(id)
  const decided = (id: string) =>
    until(() => !isBeingDecided(id), 'the decision about its cut turn')

  const handleOf = (id: string) =>
    (host as unknown as { slots: Map<string, SessionSlot> }).slots.get(id)!.session!.handle

  const open = async (): Promise<string> => {
    const { sessionId } = await host.createSession(
      {
        provider: 'claude',
        connectionId: 'claude:sign-in',
        model: 'default',
        reasoningEffort: 'medium',
      },
      person,
    )
    return sessionId
  }

  /** A conversation whose login Claude Code has been asked about, in the middle of a turn. */
  async function working(passedOnBy?: string): Promise<{ id: string; cut: ClaudeLaunch }> {
    const id = await open()
    const cut = launches.at(-1)!
    if (passedOnBy === undefined) await host.send(id, 'a long job', person)
    else
      await executeRuntimeCommand(host, person, {
        kind: 'send',
        sessionId: id,
        text: 'a long job',
        passedOnBy,
      })
    cut.fq.emit(sdkInit('provider-1', join(scratch.dir, 'work')))
    await settle()
    return { id, cut }
  }

  /** Its turn is refused, and it is started again on the login there is. */
  async function refuse({ cut }: { cut: ClaudeLaunch }): Promise<ClaudeLaunch> {
    const before = launches.length
    cut.fq.emit(refused())
    await until(() => launches.length > before, 'the reopening')
    const again = launches.at(-1)!
    again.fq.emit(sdkInit('provider-1', join(scratch.dir, 'work')))
    return again
  }

  /** It is open and sends nothing by itself; a person's message then says what was cut. */
  async function waitsForAPerson(id: string, again: ClaudeLaunch): Promise<void> {
    await decided(id)
    await settle()
    expect(again.fq.sent).toEqual([])
    await host.send(id, 'go on', person)
    await until(() => saysItWasCut(again), 'the word about its cut turn')
    expect(again.fq.sent).toHaveLength(1)
  }

  it.each([
    ['the same account', ONE, ONE],
    ['no account', undefined, undefined],
    ['no account any more', ONE, undefined],
    ['an account only now', undefined, ONE],
    ['the same email, now without its organization,', ONE, { email: 'one' }],
    ['the same email, only now with its organization,', { email: 'one' }, ONE],
  ])('goes on once where %s is named', async (_what, first, second) => {
    accounts = { 'first login': first, 'second login': second }
    const one = await working()
    login = 'second login'
    const { fq } = await refuse(one)
    await until(() => fq.sent.length === 1, 'the turn going on')
    await decided(one.id)
    expect(fq.sent).toMatchObject([{ message: { role: 'user', content: GOES_ON } }])
    const words = eventsOf(one.id).flatMap((event) =>
      event.type === 'user_turn' ? [event.text] : [],
    )
    expect(words).toEqual(['a long job', GOES_ON])

    // Refused again, it is left for a person.
    login = 'third login'
    fq.emit(refused())
    await until(() => failures(one.id).length === 2, 'the second refusal')
    await decided(one.id)
    await settle()
    expect(launches).toHaveLength(2)
    expect(renewals).toBe(0)
  })

  it.each([
    ['another account', ANOTHER],
    ['another email, without an organization,', { email: 'another' }],
    ['the same email in another organization', { email: 'one', organization: 'second' }],
  ])('waits for a person where %s is named', async (_what, named) => {
    accounts = { 'first login': ONE, 'second login': named }
    const one = await working()
    login = 'second login'
    await waitsForAPerson(one.id, await refuse(one))
    expect(renewals).toBe(0)
  })

  it('waits where the login changes to another account just as it starts again', async () => {
    accounts = { 'first login': ONE, 'second login': ONE, 'third login': ANOTHER }
    const one = await working()
    login = 'second login'
    whileStarting = () => {
      login = 'third login'
    }
    const again = await refuse(one)
    expect(again.options.env?.['CLAUDE_CODE_OAUTH_TOKEN']).toBe('third login')
    await waitsForAPerson(one.id, again)
  })

  describe('with what an assistant passed on', () => {
    let assistant: string
    const heard = () => whatItHeard(store, assistant)
    const hears = async (what: string): Promise<void> => {
      await until(() => heard().length > 0, 'the assistant to hear')
      await settle()
      expect(heard()).toEqual([expect.stringContaining(what)])
    }
    const itAnswers = ({ fq }: ClaudeLaunch) => {
      fq.emit(sdkSays('The beds are watered.'))
      fq.emit(sdkResult())
    }

    beforeEach(async () => {
      assistant = await open()
      await host.close(assistant, THE_APP_ITSELF)
    })

    it('the assistant hears only the answer of the turn that goes on', async () => {
      accounts = { 'first login': ONE, 'second login': ONE }
      const one = await working(assistant)
      login = 'second login'
      const again = await refuse(one)
      await until(() => again.fq.sent.length === 1, 'the turn going on')
      await decided(one.id)
      await settle()
      expect(heard()).toEqual([])
      itAnswers(again)
      await hears('has answered what you passed on.')
      expect(heard()[0]).toContain('The beds are watered.')
    })

    it('the assistant hears that it waits for a person', async () => {
      accounts = { 'first login': ONE, 'second login': ANOTHER }
      const one = await working(assistant)
      login = 'second login'
      await refuse(one)
      await decided(one.id)
      await hears('could not finish what you passed on')
    })

    it.each(['Resume', 'a Stop', 'a quit'])('while a pause keeps it, until %s', async (what) => {
      accounts = { 'first login': ONE, 'second login': ONE }
      const one = await working(assistant)
      login = 'second login'
      await host.pause('pause', person)
      const again = await refuse(one)
      await decided(one.id)
      await settle()
      expect(heard()).toEqual([])
      if (what === 'Resume') {
        await host.pause('resume', person)
        await until(() => again.fq.sent.length === 1, 'the turn going on')
        expect(heard()).toEqual([])
        itAnswers(again)
        await hears('has answered what you passed on.')
        return
      }
      if (what === 'a Stop') await host.interrupt(one.id, person)
      else {
        await host.closeAll()
        opensTheApp()
      }
      await hears('could not finish what you passed on')
    })
  })

  describe('while another conversation was told of another account', () => {
    /** A cut turn, and one opened since on the second login. */
    async function besideAnother(named: SessionAccount = ANOTHER) {
      accounts = { 'first login': ONE, 'second login': named }
      const one = await working()
      login = 'second login'
      const other = await open()
      await until(() => asked.includes('second login'), 'the question about the new login')
      await settle()
      return { one, other }
    }

    it('waits while that one is open, also where no answer comes now', async () => {
      const { one } = await besideAnother()
      accounts = {}
      await waitsForAPerson(one.id, await refuse(one))
      expect(asked).toEqual(['first login', 'second login'])
    })

    it.each(['is closed', 'can’t be asked'])('asks again and waits where it %s', async (how) => {
      const { one, other } = await besideAnother()
      if (how === 'is closed') await host.close(other, person)
      else {
        handleOf(other).checkSignIn = () => Promise.reject(new Error('it closed'))
      }
      await waitsForAPerson(one.id, await refuse(one))
      expect(asked).toEqual(['first login', 'second login', 'second login'])
    })

    it('goes on where that one closes while it is asked, and no answer comes', async () => {
      const { one, other } = await besideAnother()
      accounts = {}
      handleOf(other).checkSignIn = async () => {
        await host.close(other, person)
        return false
      }
      const { fq } = await refuse(one)
      await until(() => fq.sent.length === 1, 'the turn going on')
      expect(asked).toEqual(['first login', 'second login', 'second login'])
    })

    it('waits where that one was named by another email alone, and no answer comes now', async () => {
      const { one } = await besideAnother({ email: 'another' })
      accounts = {}
      await waitsForAPerson(one.id, await refuse(one))
    })

    it.each(['when asked for it', 'when asked for a third'])(
      'waits where another organization is named only later, %s',
      async (when) => {
        const { one } = await besideAnother({ email: 'one' })
        accounts['second login'] = { email: 'one', organization: 'second' }
        if (when === 'when asked for a third') {
          const third = await open()
          await until(() => asked.length === 3, 'the question asked again')
          await settle()
          await host.close(third, person)
          accounts = {}
        }
        await waitsForAPerson(one.id, await refuse(one))
      },
    )

    it('goes on where the login is replaced again and no answer comes', async () => {
      const { one, other } = await besideAnother()
      await host.close(other, person)
      login = 'third login'
      const { fq } = await refuse(one)
      await until(() => fq.sent.length === 1, 'the turn going on')
      expect(fq.sent).toMatchObject([{ message: { role: 'user', content: GOES_ON } }])
      expect(asked).toEqual(['first login', 'second login', 'third login'])
    })
  })

  describe('while Claude Code is asked whose the new login is', () => {
    let answer: () => void

    /** Started again, and the answer is still on its way. */
    async function asking(named: SessionAccount = ONE): Promise<string> {
      accounts = { 'first login': ONE, 'second login': named }
      const one = await working()
      login = 'second login'
      answering = new Promise<void>((resolve) => (answer = resolve))
      await refuse(one)
      await until(() => asked.includes('second login'), 'the question about the new login')
      return one.id
    }

    it('a pause keeps it for Resume', async () => {
      const id = await asking()
      await host.pause('pause', person)
      answer()
      await decided(id)
      expect(launches[1]!.fq.sent).toEqual([])
      await host.pause('resume', person)
      await until(() => saysItWasCut(launches[1]!), 'the turn going on at Resume')
      expect(launches[1]!.fq.sent).toHaveLength(1)
    })

    it('a pause keeps it longer than an idle program is left running', async () => {
      opensTheApp(50)
      const id = await asking()
      await host.pause('pause', person)
      answer()
      await decided(id)
      await new Promise((resolve) => setTimeout(resolve, 300))
      await host.pause('resume', person)
      await until(() => saysItWasCut(launches[1]!), 'the turn going on at Resume')
    })

    it.each([
      ['a Stop of that conversation', (id: string) => host.interrupt(id, person), true],
      ['closing it', (id: string) => host.close(id, person), true],
      ['a Stop just after Resume', (id: string) => host.interrupt(id, person), false],
    ])('%s ends what a pause kept', async (_what, stop, stillPaused) => {
      const id = await asking()
      await host.pause('pause', person)
      answer()
      await decided(id)
      const stopping = stillPaused ? stop(id) : undefined
      const resuming = host.pause('resume', person)
      await (stopping ?? stop(id))
      await resuming
      await settle()
      expect(launches.filter(saysItWasCut)).toEqual([])
      expect(eventsOf(id)).toContainEqual(
        expect.objectContaining({ type: 'work_interrupted', by: 'a-person' }),
      )
    })

    it.each([
      ['Stop now', () => host.pause('stopTurns', person)],
      ['Emergency stop', () => host.pause('endProcesses', person)],
      ['a Stop of that conversation', (id: string) => host.interrupt(id, person)],
      ['closing it', (id: string) => host.close(id, person)],
      ['archiving it', (id: string) => host.archiveConversation(id)],
      ['deleting it', (id: string) => host.deleteConversation(id, ['records'], person)],
      ['quitting', () => host.closeAll()],
    ])('%s ends it', async (what, stop) => {
      const id = await asking()
      const stopping = stop(id)
      answer()
      await stopping
      await decided(id)
      if (what !== 'quitting') await host.pause('resume', person)
      await settle()
      expect(launches.filter(saysItWasCut)).toEqual([])
    })

    it.each([
      ['a Stop of that conversation', (id: string) => host.interrupt(id, person)],
      ['Stop now', () => host.pause('stopTurns', person)],
    ])('%s ends it also where the clock was set back', async (_what, stop) => {
      const id = await asking()
      clock = () => Date.now() - 3_600_000
      await stop(id)
      await host.pause('resume', person)
      answer()
      await decided(id)
      await settle()
      expect(launches.filter(saysItWasCut)).toEqual([])
    })

    it.each([
      ['a Stop of that conversation', (id: string) => host.interrupt(id, person)],
      ['Stop now', () => host.pause('stopTurns', person)],
    ])('%s goes to Claude Code once the turn is on its way there', async (_what, stop) => {
      const id = await asking()
      const handle = handleOf(id)
      const send = vi.spyOn(handle, 'send').mockReturnValue(new Promise(() => {}))
      const interrupt = vi.spyOn(handle, 'interrupt').mockResolvedValue(undefined)
      answer()
      await until(() => send.mock.calls.length === 1, 'the turn on its way')
      expect(handle.status()).toBe('idle')
      await stop(id)
      expect(interrupt).toHaveBeenCalledOnce()
      expect(stopsIn(id)).toHaveLength(1)
    })

    describe('and a person wrote something new meanwhile', () => {
      async function wroteSomethingNew(): Promise<{ id: string; again: ClaudeLaunch }> {
        const id = await asking()
        const again = launches.at(-1)!
        await host.send(id, 'something new', person)
        await settle()
        expect(again.fq.sent).toHaveLength(1)
        return { id, again }
      }

      it('a Stop is recorded once, for the turn that runs', async () => {
        const { id, again } = await wroteSomethingNew()
        const stopping = host.interrupt(id, person)
        again.fq.emit(sdkResult())
        await stopping
        answer()
        await decided(id)
        await settle()
        expect(stopsIn(id)).toHaveLength(1)
        expect(askedToSendAMessage(id)).toEqual([])
        expect(again.fq.sent).toHaveLength(1)
      })

      it('Stop now records nothing once that turn has ended', async () => {
        const { id, again } = await wroteSomethingNew()
        again.fq.emit(sdkResult())
        await until(() => handleOf(id).status() === 'idle', 'the end of the new turn')
        await host.pause('stopTurns', person)
        answer()
        await decided(id)
        await settle()
        expect(stopsIn(id)).toEqual([])
        expect(askedToSendAMessage(id)).toEqual([])
        expect(again.fq.sent).toHaveLength(1)
      })
    })

    // What waits in a conversation stays there after a quit only where it was stopped alone.
    describe('a stop is recorded', () => {
      const alone = (id: string) => host.interrupt(id, person)
      const everyAgent = () => host.pause('stopTurns', person)
      const waits = (id: string) => host.queueMessage(id, WAITED, person)
      const setsTheClockBack = async () => {
        clock = () => Date.now() - 3_600_000
      }
      const isRecorded = (id: string, stops?: 'of-it-alone') =>
        noWordsSinceAPersonsStop(store, id, stops)

      /** What waited there goes in once everything is resumed after a quit, or stays. */
      async function quitAndResume(id: string, goes: boolean): Promise<void> {
        await host.closeAll()
        const before = launches.length
        opensTheApp()
        await settle()
        await host.pause('resume', person)
        if (goes) {
          await until(() => launches.length > before, 'the start for what waited')
          const { fq } = launches.at(-1)!
          fq.emit(sdkInit('provider-1', join(scratch.dir, 'work')))
          await until(() => JSON.stringify(fq.sent).includes(WAITED), 'what waited')
        } else {
          await settle()
          expect(launches).toHaveLength(before)
          expect(store.messagesWaitingIn(id).map(({ text }) => text)).toContain(WAITED)
        }
      }

      it.each([
        ['as one of it alone', [alone], true],
        ['as one of every agent', [everyAgent], false],
        ['as one of it alone after one of every agent', [everyAgent, alone], true],
        ['as one of it alone before one of every agent', [alone, everyAgent], true],
      ])('%s', async (_what, stops, ofItAlone) => {
        const id = await asking()
        for (const stop of stops) await stop(id)
        answer()
        await decided(id)
        expect(isRecorded(id)).toBe(true)
        expect(isRecorded(id, 'of-it-alone')).toBe(ofItAlone)
      })

      it.each([
        ['of it alone', alone, true],
        ['of every agent', everyAgent, false],
      ])('as one %s while a pause keeps the turn', async (_what, stop, ofItAlone) => {
        const id = await asking()
        await host.pause('pause', person)
        answer()
        await decided(id)
        await stop(id)
        expect(isRecorded(id)).toBe(true)
        expect(isRecorded(id, 'of-it-alone')).toBe(ofItAlone)
      })

      // Whether it is pressed while Claude Code is asked, or once the pause keeps the turn.
      describe.each(['while it is asked', 'once it is kept'])('%s', (when) => {
        it.each([
          ['a stop of it alone', [alone], false],
          ['a stop of every agent', [everyAgent], true],
          ['a stop of it alone and words after it', [alone, waits], true],
          ['a stop of it alone, words after it and one more stop', [alone, waits, alone], false],
          ['a stop of it alone once the clock was set back', [setsTheClockBack, alone], false],
          [
            'a stop of it alone and, once the clock was set back, words after it',
            [alone, setsTheClockBack, waits],
            true,
          ],
        ])('%s, and a quit: what waited there goes at Resume or stays', async (_w, acts, goes) => {
          const id = await asking()
          await host.pause('pause', person)
          await waits(id)
          if (when === 'once it is kept') {
            answer()
            await decided(id)
          }
          for (const act of acts) {
            await settle()
            await act(id)
          }
          answer()
          await decided(id)
          await quitAndResume(id, goes)
        })
      })

      it('also right after the refusal, in a turn its program began after an earlier stop', async () => {
        const { id, cut } = await working()
        const stopping = alone(id)
        cut.fq.emit(sdkResult())
        await stopping
        await settle()
        cut.fq.emit(sdkSays('One more thing'))
        await host.pause('pause', person)
        await waits(id)
        await settle()
        const pressed = vi.fn()
        handleOf(id).checkSignIn = async () => {
          if (!isBeingDecided(id)) return false
          pressed()
          await alone(id)
          return true
        }
        login = 'second login'
        await refuse({ cut })
        await decided(id)
        expect(pressed).toHaveBeenCalled()
        await quitAndResume(id, false)
      })

      it('as one of it alone while Stop now still waits for its turn to end', async () => {
        const { id, cut } = await working()
        await host.pause('pause', person)
        await waits(id)
        const stopping = [everyAgent(), alone(id), alone(id)]
        await settle()
        cut.fq.emit(sdkResult())
        await Promise.all(stopping)
        await settle()
        expect(stopsIn(id)).toHaveLength(2)
        await quitAndResume(id, false)
      })

      it('as the last act there also where the turn goes on just as it is pressed', async () => {
        const id = await asking()
        let taken!: () => void
        const send = vi
          .spyOn(handleOf(id), 'send')
          .mockReturnValue(new Promise<void>((resolve) => (taken = resolve)))
        answer()
        await until(() => send.mock.calls.length === 1, 'the turn on its way')
        await host.pause('pause', person)
        await waits(id)
        vi.spyOn(handleOf(id), 'interrupt').mockResolvedValue(undefined)
        await alone(id)
        taken()
        await decided(id)
        const turns = eventsOf(id).filter(({ type }) => type === 'user_turn')
        expect(turns.at(-1)).toMatchObject({ appNotice: 'a-turn-continued-after-sign-in' })
        await quitAndResume(id, false)
      })

      it('a Close holds words through a quit when an automatic turn is handed over just after it', async () => {
        const id = await asking()
        const handle = handleOf(id)
        let tookTurn!: () => void
        const handover = new Promise<void>((resolve) => (tookTurn = resolve))
        const send = vi.spyOn(handle, 'send').mockReturnValue(handover)
        const close = handle.close.bind(handle)
        let allowClose!: () => void
        const closeGate = new Promise<void>((resolve) => (allowClose = resolve))
        vi.spyOn(handle, 'close').mockImplementation(async (reason) => {
          await closeGate
          await close(reason)
        })

        let closing: Promise<void> | undefined
        try {
          answer()
          await until(() => send.mock.calls.length === 1, 'the automatic turn on its way')
          await host.pause('pause', person)
          await waits(id)
          host.noteUserCommand(id, 'closed', person)
          closing = host.close(id, person)
          tookTurn()
          await decided(id)
          const closeRow = store.newestOfType?.(id, 'user_command')
          const turnRow = store.newestOfType?.(id, 'user_turn')
          expect(closeRow?.event).toMatchObject({ command: 'closed' })
          const launchRow = store.newestOfType?.(id, 'launched')
          expect(launchRow?.ordinal).toBeLessThan(closeRow!.ordinal)
          expect(turnRow?.event).toMatchObject({ appNotice: 'a-turn-continued-after-sign-in' })
          expect(turnRow!.ordinal).toBeGreaterThan(closeRow!.ordinal)
        } finally {
          tookTurn()
          allowClose()
          await closing
        }

        await quitAndResume(id, false)
      })

      it('once, where Stop now and Emergency stop are pressed while it starts again', async () => {
        accounts = { 'first login': ONE, 'second login': ONE }
        const { id, cut } = await working()
        let pressing: Promise<unknown> | undefined
        whileStarting = () => {
          whileStarting = () => {}
          const { slots } = host as unknown as { slots: Map<string, SessionSlot> }
          expect(slots.get(id)).toMatchObject({ session: null })
          pressing = Promise.all([everyAgent(), host.pause('endProcesses', person)])
        }
        login = 'second login'
        cut.fq.emit(refused())
        await until(() => pressing !== undefined, 'the start')
        await pressing
        await decided(id)
        await settle()
        expect(stopsIn(id)).toHaveLength(1)
        expect(askedToSendAMessage(id)).toHaveLength(1)
        expect(launches.filter(saysItWasCut)).toEqual([])
      })

      it('also where another account is named', async () => {
        const id = await asking(ANOTHER)
        await alone(id)
        answer()
        await decided(id)
        expect(isRecorded(id, 'of-it-alone')).toBe(true)
      })
    })
  })

  describe('Waiting on you', () => {
    let answer: () => void

    beforeEach(() => {
      accounts = { 'first login': ONE, 'second login': ONE }
    })

    /** Its turn was refused and it is started again; whose the login is stays unanswered. */
    async function asking(words?: string): Promise<string> {
      const one = await working()
      if (words !== undefined) {
        await host.pause('pause', person)
        await host.queueMessage(one.id, words, person)
        expect(store.messagesWaitingIn(one.id).map(({ text }) => text)).toEqual([words])
      }
      login = 'second login'
      answering = new Promise<void>((resolve) => (answer = resolve))
      await refuse(one)
      await until(() => asked.includes('second login'), 'the question about the new login')
      return one.id
    }

    async function listed(): Promise<{ holder: string; kind: string; because?: string }[]> {
      // A notice is planned, not delivered and then listed: one look each.
      for (let look = 0; look < 3; look++) {
        await (host as unknown as { workReconciler: { run(): Promise<void> } }).workReconciler.run()
        await settle()
      }
      return host.workIncidentsForAPerson().rows.map(({ holder, kind, recovery }) => ({
        holder,
        kind,
        ...(recovery === undefined ? {} : { because: recovery.because }),
      }))
    }
    const waiting = (holder: string, kind = 'recovery-declined') => [
      { holder, kind, because: 'sign-in' },
    ]

    const takesOn = (id: string, title: string) =>
      callAs(host, id, 'take_on_work', {
        title,
        brief: `Plan the ${title}.`,
        definition_of_done: 'It is planned.',
      })

    it('lists it once where another account is named, until a person writes there', async () => {
      const begun = Date.now()
      accounts['second login'] = ANOTHER
      const one = await working()
      expect(await listed()).toEqual([])
      login = 'second login'
      const again = await refuse(one)
      await decided(one.id)
      expect(await listed()).toEqual(waiting(one.id))
      expect(host.workIncidentsForAPerson().rows[0]!.since).toBeGreaterThanOrEqual(begun)
      expect(again.fq.sent).toEqual([])
      await host.send(one.id, 'go on', person)
      expect(await listed()).toEqual([])
      again.fq.emit(sdkResult())
      expect(await listed()).toEqual([])
    })

    it('lists one cut turn once, however many tasks it was on', async () => {
      accounts['second login'] = ANOTHER
      const one = await working()
      for (const title of ['Trip', 'Garden']) await takesOn(one.id, title)
      login = 'second login'
      await refuse(one)
      await decided(one.id)
      expect(store.newestOfType?.(one.id, 'work_recovery')?.event).toMatchObject({
        pieces: { length: 3 },
      })
      expect(await listed()).toEqual(waiting(one.id))
    })

    it('lists it no longer once a person’s words wait there for Resume', async () => {
      accounts['second login'] = ANOTHER
      const one = await working()
      login = 'second login'
      await refuse(one)
      await decided(one.id)
      expect(await listed()).toEqual(waiting(one.id))
      await host.pause('pause', person)
      expect(await listed()).toEqual(waiting(one.id))
      await host.queueMessage(one.id, WAITED, person)
      expect(await listed()).toEqual([])
    })

    it('lists it no longer once another agent’s message waits there for Resume', async () => {
      accounts['second login'] = ANOTHER
      const other = await working()
      const one = await working()
      login = 'second login'
      await refuse(one)
      await decided(one.id)
      expect(await listed()).toEqual(waiting(one.id))
      await host.pause('pause', person)
      await callAs(host, other.id, 'message_agent', { agent: one.id, text: WAITED })
      expect(await listed()).toEqual([])
    })

    it('shows a later turn a person stopped as stopped, not as the old cut', async () => {
      accounts['second login'] = ANOTHER
      const one = await working()
      await takesOn(one.id, 'Trip')
      login = 'second login'
      const again = await refuse(one)
      await decided(one.id)
      expect(await listed()).toEqual(waiting(one.id))
      const cutAt = host.workIncidentsForAPerson().rows[0]!.since
      await host.send(one.id, 'go on', person)
      expect(await listed()).toEqual([])
      await host.interrupt(one.id, person)
      again.fq.emit(sdkResult())
      expect(await listed()).toEqual([{ holder: one.id, kind: 'stopped' }])
      expect(host.workIncidentsForAPerson().rows[0]!.since).toBeGreaterThan(cutAt)
    })

    it('shows the old cut no longer where a later turn is stopped before the next look', async () => {
      accounts['second login'] = ANOTHER
      const one = await working()
      await takesOn(one.id, 'Trip')
      login = 'second login'
      const again = await refuse(one)
      await decided(one.id)
      expect(await listed()).toEqual(waiting(one.id))
      const { workReconciler } = host as unknown as {
        workReconciler: { run(): Promise<void> }
      }
      const looks = vi.spyOn(workReconciler, 'run').mockResolvedValue()
      await host.send(one.id, 'go on', person)
      expect(host.workIncidentsForAPerson().rows).toEqual([])
      await host.interrupt(one.id, person)
      again.fq.emit(sdkResult())
      await until(() => store.theOpenTurn(one.id) === null, 'the end of the stopped turn')
      expect(host.workIncidentsForAPerson().rows).toEqual([])
      looks.mockRestore()
      expect(await listed()).toEqual([{ holder: one.id, kind: 'stopped' }])
    })

    /** The app is gone without a quit, and the next start has only what was saved. */
    async function crashes(): Promise<void> {
      answering = Promise.resolve()
      store = createSessionStore(scratch.db)
      opensTheApp()
      await settle()
    }

    it.each([
      ['lists it', false],
      ['lists nothing where a person stopped it', true],
    ])('%s after a crash while it is asked', async (_what, stopped) => {
      const id = await asking()
      if (stopped) await host.interrupt(id, person)
      await crashes()
      expect(await listed()).toEqual(stopped ? [] : waiting(id, 'recovery-failed'))
      answer()
    })

    it.each([
      ['goes once', false],
      ['stays where a person stopped it', true],
    ])('after a crash during Pause, what waits behind the cut turn %s', async (_what, stopped) => {
      const id = await asking(WAITED)
      const waits = () => store.messagesWaitingIn(id).map(({ text }) => text)
      expect(waits()).toEqual([WAITED])
      expect(failures(id)).toContainEqual(expect.objectContaining({ loginRefused: true }))
      if (stopped) {
        host.noteUserCommand(id, 'interrupted', person)
        await host.interrupt(id, person)
      }
      const before = launches.length
      await crashes()
      expect(launches).toHaveLength(before)
      expect(waits()).toEqual([WAITED])
      await host.pause('resume', person)
      if (stopped) {
        await settle()
        expect(launches).toHaveLength(before)
        expect(waits()).toEqual([WAITED])
      } else {
        await until(() => launches.length > before, 'the start for what waited')
        const { fq } = launches.at(-1)!
        fq.emit(sdkInit('provider-1', join(scratch.dir, 'work')))
        await until(() => JSON.stringify(fq.sent).includes(WAITED), 'what waited')
        await settle()
        expect(fq.sent).toHaveLength(1)
        expect(launches).toHaveLength(before + 1)
        expect(waits()).toEqual([])
      }
      expect(await listed()).toEqual([])
      const turns = eventsOf(id).filter(({ type }) => type === 'user_turn')
      expect(turns).toHaveLength(stopped ? 1 : 2)
      expect(JSON.stringify(turns)).not.toContain('a-turn-continued-after-sign-in')
      answer()
    })

    it('lists nothing while it is decided, nor once it goes on', async () => {
      const id = await asking()
      expect(await listed()).toEqual([])
      answer()
      await until(() => launches.at(-1)!.fq.sent.length === 1, 'the turn going on')
      await decided(id)
      expect(await listed()).toEqual([])
    })

    it.each(['while it is asked', 'while a pause keeps it'])(
      'lists it after a quit %s',
      async (when) => {
        const id = await asking()
        if (when === 'while a pause keeps it') {
          await host.pause('pause', person)
          answer()
          await decided(id)
        }
        const quitting = host.closeAll()
        answer()
        await quitting
        opensTheApp()
        await settle()
        expect(await listed()).toMatchObject([{ holder: id, because: 'sign-in' }])
        await host.pause('resume', person)
        expect(await listed()).toHaveLength(1)
      },
    )

    it.each([
      ['goes on at Resume', true],
      ['can’t go on at Resume', false],
    ])('lists nothing while a pause keeps it; then it %s', async (_what, goesOn) => {
      const id = await asking()
      await host.pause('pause', person)
      answer()
      await decided(id)
      expect(await listed()).toEqual([])
      const send = vi.spyOn(handleOf(id), 'send')
      if (!goesOn) {
        Object.assign(launches.at(-1)!.fq, {
          setModel: () => Promise.reject(new Error('no such model')),
        })
        await handleOf(id).setModel('haiku')
      }
      await host.pause('resume', person)
      await until(() => send.mock.calls.length === 1, 'the turn on its way')
      await settle()
      expect(await listed()).toEqual(goesOn ? [] : waiting(id))
    })

    it.each([
      ['a Stop of that conversation', (id: string) => host.interrupt(id, person)],
      ['Stop now', () => host.pause('stopTurns', person)],
    ])('%s lists nothing', async (_what, stop) => {
      const id = await asking()
      await stop(id)
      answer()
      await decided(id)
      await host.pause('resume', person)
      expect(await listed()).toEqual([])
    })
  })
})
