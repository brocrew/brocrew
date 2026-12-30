import { describe, expect, it } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { Stops } from './helpers/cut-account-cases'
import {
  CUT,
  installCutFixture,
  itsHandle,
  itsProgramStops,
  itsSignInIsRefused,
  itsTurnMeetsTheLimit,
  ledger,
  now,
  opensOne,
  setClock,
  settle,
  SOON,
  starts,
  stateOf,
  TOO_LATE,
  waitFor,
  window,
} from './helpers/a-cut-turn-fixture'
import { deferredRelease } from './helpers/test-timing'
import { whatItHeard } from './helpers/what-an-assistant-heard'

const ANSWERED = expect.stringMatching(/(has answered|is done with) what you passed on\./)
const NOT_FINISHED = expect.stringContaining('could not finish what you passed on')
const STOPPED = expect.stringContaining('was stopped while on what you passed on.')
const AN_HOUR = 60 * 60_000

describe('an assistant hears one ending of what it passed on', () => {
  installCutFixture()

  let assistant = ''
  let agent = ''
  const heard = () => whatItHeard(now.store, assistant)

  /** An agent at work on what the assistant passed on. */
  async function atWork(stops: Stops = {}): Promise<void> {
    starts(CUT - 60_000, { turnsStayOpen: true, ...stops })
    assistant = await opensOne(stops)
    agent = await opensOne(stops)
    await settle()
    setClock(CUT - 10_000)
    await executeRuntimeCommand(now.host, window, {
      kind: 'queueMessage',
      sessionId: agent,
      text: 'read the menu',
      passedOnBy: assistant,
    })
    await settle()
    setClock(CUT)
  }
  const itFinishes = (): void =>
    (
      itsHandle(agent) as unknown as { machine: { completeTurn(outcome: string): void } }
    ).machine.completeTurn('completed')
  const goesOn = async (): Promise<void> => {
    await waitFor(() => stateOf(agent) === 'sent', 'the turn going on')
    await settle()
  }
  const hears = async (what: unknown): Promise<void> => {
    await waitFor(() => heard().length > 0, 'the assistant to hear')
    await settle()
    expect(heard()).toEqual([what])
  }

  it('after its program stopped, once the turn that goes on has ended', async () => {
    await atWork()
    itsProgramStops(agent)
    await goesOn()
    expect(heard()).toEqual([])
    itFinishes()
    await hears(ANSWERED)
  })

  it('after its program stopped, that it does not go on: on another account', async () => {
    await atWork()
    itsProgramStops(agent)
    ;(now.stops as { account?: Stops['account'] }).account = 'bea'
    await hears(NOT_FINISHED)
    expect(stateOf(agent)).toEqual({ ended: 'not-same-account' })
  })

  it('after its program stopped, that it does not go on: a person closed it', async () => {
    await atWork()
    itsProgramStops(agent)
    await waitFor(() => stateOf(agent) === 'pending', 'its cut')
    await settle()
    expect(heard()).toEqual([])
    await now.host.close(agent, window)
    await hears(NOT_FINISHED)
  })

  it('after its program stopped, of the turn a person’s new words started first', async () => {
    await atWork()
    itsProgramStops(agent)
    await waitFor(() => stateOf(agent) === 'pending', 'its cut')
    await now.host.startAndSend(agent, 'are you there?', window)
    await waitFor(() => typeof stateOf(agent) === 'object', 'the cut to end')
    await settle()
    expect(heard()).toEqual([])
    itFinishes()
    await hears(ANSWERED)
  })

  it('after a usage limit, once the turn that goes on at its reset has ended', async () => {
    await atWork({ limitLookMs: 50 })
    const resetsAt = itsTurnMeetsTheLimit(agent, AN_HOUR)
    await settle()
    expect(heard()).toEqual([])
    setClock(resetsAt + 1_000)
    await goesOn()
    expect(heard()).toEqual([])
    itFinishes()
    await hears(ANSWERED)
  })

  it('at once after a usage limit that names no reset', async () => {
    await atWork()
    itsTurnMeetsTheLimit(agent, null)
    await hears(NOT_FINISHED)
  })

  it('after a quit while the usage limit held', async () => {
    await atWork({ limitLookMs: 50 })
    const resetsAt = itsTurnMeetsTheLimit(agent, AN_HOUR)
    await settle()
    await now.host.closeAll()
    expect(heard()).toEqual([])
    starts(resetsAt + 1_000, { limitLookMs: 50 })
    await hears(ANSWERED)
  })

  it.each(['a quit', 'a crash'])('after %s, once the turn that goes on has ended', async (how) => {
    await atWork()
    if (how === 'a quit') await now.host.closeAll()
    expect(heard()).toEqual([])
    starts(SOON)
    await hears(ANSWERED)
    expect(stateOf(agent)).toBe('sent')
  })

  it.each(['a quit', 'a crash'])('after %s, that it does not go on', async (how) => {
    await atWork()
    if (how === 'a quit') await now.host.closeAll()
    starts(TOO_LATE)
    await hears(STOPPED)
    expect(stateOf(agent)).toEqual({ ended: 'too-old' })
  })

  it('after a quit in the turn that already went on once', async () => {
    await atWork()
    itsProgramStops(agent)
    await goesOn()
    await now.host.closeAll()
    expect(heard()).toEqual([])
    starts(SOON)
    await hears(ANSWERED)
  })

  describe('after its sign-in was refused', () => {
    /** The login it starts on, renewed once `renews` lets it. */
    const aSignIn = (renews: () => Promise<void> = async () => {}) => {
      const signIn = {
        login: 'the first login',
        renews: async () => {
          await renews()
          signIn.login = 'the renewed login'
        },
      }
      return signIn
    }
    const itGoesOn = () =>
      ledger(agent).some(
        (event) =>
          event.type === 'user_turn' && event.appNotice === 'a-turn-continued-after-sign-in',
      )
    const isDecided = () =>
      ledger(agent).some((event) => event.type === 'work_recovery' && event.phase !== 'pending')

    it('and renewed, once the turn that goes on has ended', async () => {
      await atWork({ signIn: aSignIn() })
      itsSignInIsRefused(agent)
      await waitFor(itGoesOn, 'the turn going on')
      await settle()
      expect(heard()).toEqual([])
      itFinishes()
      await hears(ANSWERED)
    })

    it('and could not be renewed', async () => {
      await atWork({ signIn: { login: 'the only login', renews: async () => {} } })
      itsSignInIsRefused(agent)
      await hears(NOT_FINISHED)
    })

    it.each(['resume', 'stopTurns', 'a quit'] as const)(
      'and a pause keeps the turn, until %s',
      async (what) => {
        const { promise, release } = deferredRelease()
        await atWork({ signIn: aSignIn(() => promise) })
        itsSignInIsRefused(agent)
        await now.host.pause('pause', window)
        release()
        await waitFor(isDecided, 'the decision about its cut turn')
        await settle()
        expect(heard()).toEqual([])
        if (what === 'a quit') await now.host.closeAll()
        else await now.host.pause(what, window)
        if (what !== 'resume') return hears(NOT_FINISHED)
        await waitFor(itGoesOn, 'the turn going on')
        expect(heard()).toEqual([])
        itFinishes()
        await hears(ANSWERED)
      },
    )
  })
})
