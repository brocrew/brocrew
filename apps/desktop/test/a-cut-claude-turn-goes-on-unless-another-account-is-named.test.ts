import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionStore } from '../src/main/db/session-store'
import { prepareOnTheLogin } from '../src/main/connections/claude/subscription'
import type { ProviderAuthOps } from '../src/main/connections/homes'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { pollUntil, settle } from './helpers/test-timing'
import { type ClaudeLaunch, GOES_ON, refused, scriptedClaude } from './lib/a-window-over-a-host'
import { fixtureLaunches, RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'
import { sdkInit } from './lib/scripted-claude-query'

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
  let accounts: Record<string, string | undefined>
  let answering: Promise<unknown>
  let asked: string[]
  let renewals: number
  let launches: ClaudeLaunch[]
  let whileStarting: () => void

  beforeEach(() => {
    store = scratch.store
    login = 'first login'
    accounts = {}
    answering = Promise.resolve()
    asked = []
    renewals = 0
    launches = []
    whileStarting = () => {}
    host = scratch.host({
      ...fixtureLaunches(() => scratch.dir),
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
    ['the same account', 'one', 'one'],
    ['no account', undefined, undefined],
    ['no account any more', 'one', undefined],
    ['an account only now', undefined, 'one'],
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

  it('waits for a person where another account is named', async () => {
    accounts = { 'first login': 'one', 'second login': 'another' }
    const one = await working()
    login = 'second login'
    await waitsForAPerson(one.id, await refuse(one))
    expect(renewals).toBe(0)
  })

  it('waits where the login changes to another account just as it starts again', async () => {
    accounts = { 'first login': 'one', 'second login': 'one', 'third login': 'another' }
    const one = await working()
    login = 'second login'
    whileStarting = () => {
      login = 'third login'
    }
    const again = await refuse(one)
    expect(again.options.env?.['CLAUDE_CODE_OAUTH_TOKEN']).toBe('third login')
    await waitsForAPerson(one.id, again)
  })

  it.each(['still open', 'closed since'])(
    'waits where a conversation %s was told of another account, and no answer comes now',
    async (which) => {
      accounts = { 'first login': 'one', 'second login': 'another' }
      const one = await working()
      login = 'second login'
      const other = await open()
      await until(() => asked.includes('second login'), 'the question about the new login')
      await settle()
      accounts = {}
      if (which === 'closed since') await host.close(other, person)
      await waitsForAPerson(one.id, await refuse(one))
    },
  )

  describe('while Claude Code is asked whose the new login is', () => {
    let answer: () => void

    /** Started again, and the answer is still on its way. */
    async function asking(): Promise<string> {
      accounts = { 'first login': 'one', 'second login': 'one' }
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
