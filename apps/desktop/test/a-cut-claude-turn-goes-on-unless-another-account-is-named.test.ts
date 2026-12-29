import { join } from 'node:path'
import type { SessionAccount } from '@brobot2/runtime'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionStore } from '../src/main/db/session-store'
import { prepareOnTheLogin } from '../src/main/connections/claude/subscription'
import type { ProviderAuthOps } from '../src/main/connections/homes'
import type { SessionSlot } from '../src/main/runtime/host-split/session-slot'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { pollUntil, settle } from './helpers/test-timing'
import { type ClaudeLaunch, GOES_ON, refused, scriptedClaude } from './lib/a-window-over-a-host'
import { fixtureLaunches, RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'
import { sdkInit } from './lib/scripted-claude-query'

const ONE = { email: 'one', organization: 'first' }
const ANOTHER = { email: 'another', organization: 'first' }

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
    host = scratch.host({
      ...fixtureLaunches(() => scratch.dir),
      now: () => clock(),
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
  })

  const eventsOf = (id: string) => store.events(id).map((entry) => entry.event)
  const failures = (id: string) =>
    eventsOf(id).filter((event) => event.type === 'turn' && event.state === 'failed')
  const saysItWasCut = ({ fq }: ClaudeLaunch) => JSON.stringify(fq.sent).includes('was cut off at')
  const decided = (id: string) =>
    until(
      () =>
        !(
          host as unknown as { aReopenIsBeingDecidedFor: Map<string, number> }
        ).aReopenIsBeingDecidedFor.has(id),
      'the decision about its cut turn',
    )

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
  async function working(): Promise<{ id: string; cut: ClaudeLaunch }> {
    const id = await open()
    const cut = launches.at(-1)!
    await host.send(id, 'a long job', person)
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
    async function asking(): Promise<string> {
      accounts = { 'first login': ONE, 'second login': ONE }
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

    it('a Stop goes to Claude Code once the turn is on its way there', async () => {
      const id = await asking()
      const handle = handleOf(id)
      const send = vi.spyOn(handle, 'send').mockReturnValue(new Promise(() => {}))
      const interrupt = vi.spyOn(handle, 'interrupt').mockResolvedValue(undefined)
      answer()
      await until(() => send.mock.calls.length === 1, 'the turn on its way')
      expect(handle.status()).toBe('idle')
      await host.interrupt(id, person)
      expect(interrupt).toHaveBeenCalledOnce()
    })

    it('a Stop of that conversation says that a person ended it', async () => {
      const id = await asking()
      await host.interrupt(id, person)
      answer()
      await decided(id)
      expect(eventsOf(id)).toContainEqual(
        expect.objectContaining({ type: 'work_interrupted', by: 'a-person' }),
      )
    })
  })
})
