import { beforeEach, describe, expect, it } from 'vitest'
import type { AuthState, SessionAccount, SessionHandle } from '@brobot2/runtime'
import { FakeProviderSessions, FakeRuntime, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { ProviderAuthOps } from '../src/main/connections/homes'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import type { ProvidersChangedMessage } from '../src/shared/runtime-ipc'
import { pollUntil, settle } from './helpers/test-timing'
import { fixtureLaunches, RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

/**
 * A login moved to another account while agents run something in the background. A reopen would end
 * that work, so they stay on the account before, and what is sent to them waits. A person is told
 * who they are, and can move them.
 */

/** The sign-in this computer holds: whose it is, and a new token each time it changes. */
interface Login {
  account: string
  token: number
}

/**
 * A provider whose lives remember the login they started on, as the real adapters do. Claude's never
 * say whose it is: the program names only the account of the login it holds now.
 */
class OnALogin extends FakeRuntime {
  constructor(
    private readonly plays: 'claude' | 'codex',
    private readonly login: Login,
    sessions: FakeProviderSessions,
    private readonly handles: FakeSessionHandle[],
    private readonly looked: Set<SessionHandle>,
  ) {
    super(plays, { sessions })
  }

  override start(...args: Parameters<FakeRuntime['start']>) {
    return this.onTheLoginOfNow(super.start(...args))
  }

  override resume(...args: Parameters<FakeRuntime['resume']>) {
    return this.onTheLoginOfNow(super.resume(...args))
  }

  private async onTheLoginOfNow(starting: Promise<FakeSessionHandle>): Promise<FakeSessionHandle> {
    const { login, plays } = this
    const started = { ...login }
    let superseded = false
    // Both find their sign-in replaced when the same account signs in again.
    const moved = (): boolean => login.token !== started.token
    const says: Partial<Record<keyof SessionHandle, PropertyDescriptor>> = {
      account: { value: () => (plays === 'claude' ? null : undefined) },
      signInTag: { value: () => (plays === 'codex' ? `tag of ${started.account}` : null) },
      signInSuperseded: { get: () => superseded },
      checkSignIn: {
        configurable: true,
        value: async () => {
          this.looked.add(handle)
          return (superseded ||= moved())
        },
      },
      signInIsTheSameAccount: {
        value: async () => plays === 'codex' && login.account === started.account,
      },
    }
    const handle = Object.defineProperties(await starting, says as PropertyDescriptorMap)
    this.handles.push(handle)
    return handle
  }
}

describe.each(['claude', 'codex'] as const)('%s · agents on the account before', (provider) => {
  const scratch = hostsOverAScratchDatabase('brobot2-previous-account-')
  let host: RuntimeHost
  let window: RecordingSink
  let login: Login
  let handles: FakeSessionHandle[]
  let told: ProvidersChangedMessage[]
  let checks: number
  let asked: number
  let answering: Promise<unknown>
  let organization: string | undefined
  let looked: Set<SessionHandle>

  beforeEach(() => {
    login = { account: 'first@example.com', token: 1 }
    handles = []
    told = []
    checks = 0
    asked = 0
    answering = Promise.resolve()
    organization = undefined
    looked = new Set()
    window = new RecordingSink()
    const sessions = new FakeProviderSessions()
    let counter = 0
    host = scratch.host({
      ...fixtureLaunches(() => scratch.dir),
      createRuntime: () => new OnALogin(provider, login, sessions, handles, looked),
      prepareProviderHome: () => scratch.dir,
      newSessionId: () => `sess_${String(++counter)}`,
      providersMoved: (message) => void told.push(message),
      statesMoved: () => {},
      providerAuth: {
        check: async (): Promise<AuthState> => {
          checks++
          const named = provider === 'codex' ? { account: login.account } : {}
          return { state: 'usable', login: 'account', ...named, expiresAt: null }
        },
        whoseLogin: (of: string): Promise<SessionAccount> | undefined => {
          if (of !== 'claude') return undefined
          asked++
          const now = {
            email: `fingerprint of ${login.account}`,
            ...(organization === undefined ? {} : { organization }),
          }
          return answering.then(() => now)
        },
      } as unknown as ProviderAuthOps,
    })
  })

  const open = async (): Promise<{ id: string; handle: FakeSessionHandle }> => {
    const { sessionId } = await host.createSession({ provider, approvalMode: 'auto' }, window)
    const handle = handles.at(-1)!
    if (provider === 'claude') await until(() => looked.has(handle))
    return { id: sessionId, handle }
  }
  /** One that runs a command in the background, named as its call named it. */
  const atWork = async (command: string) => {
    const one = await open()
    one.handle.simulateBackgroundWork({
      running: [{ id: 'task', kind: 'local_bash', description: command }],
    })
    await until(() => of(one.id).some((event) => event.type === 'background_work'))
    return one
  }
  const of = (id: string): TranscriptEvent[] =>
    window.messages.filter((one) => one.sessionId === id).map((one) => one.event)
  const until = (holds: () => boolean) => pollUntil(holds, 'the app to get there')
  const switchTo = (account: string): void => {
    login.account = account
    login.token++
  }
  const kept = (): readonly string[] =>
    host.keptOnThePreviousAccount().flatMap((one) => one.conversations)
  const connectionOf = (id: string): string =>
    host.resumableSessions().find((row) => row.sessionId === id)!.connectionId!
  const send = (from: string, to: string, text: string) =>
    agentToolsFor(host, from)
      .tools.find((one) => one.name === 'message_agent')!
      .call({ agent: to, text, kind: 'note' })
  const happened = (id: string, type: TranscriptEvent['type']) =>
    of(id).filter((event) => event.type === type)
  const answers = (id: string) =>
    of(id).flatMap((event) => (event.type === 'assistant_message' ? [event.text] : []))

  it('counts who stays there, tells the windows as that moves, and says nobody once nobody is', async () => {
    const [one, other, idle] = [await atWork('the tests'), await atWork('a build'), await open()]
    expect(kept()).toEqual([])

    switchTo('second@example.com')
    await open()
    await until(() => kept().length > 0)
    expect(kept()).toEqual([one.id, other.id])
    expect(kept()).not.toContain(idle.id)
    await until(() => told.some((message) => message.what === 'previous-account'))

    told.length = 0
    one.handle.simulateBackgroundWork({ running: [] })
    await until(() => kept().length === 1)
    other.handle.simulateBackgroundWork({ running: [] })
    await until(() => kept().length === 0)
    await until(() => told.filter((message) => message.what === 'previous-account').length === 2)
  })

  it('a renewed or repeated sign-in of the same account leaves nobody behind', async () => {
    const worker = await atWork('the tests')
    login.token++
    const sender = await open()
    await send(sender.id, worker.id, 'a note')
    // Codex goes on with it on the sign-in it has, so its background work isn't ended for it.
    if (provider === 'codex') await until(() => answers(worker.id).length === 1)
    await host.checkProviderAuth(provider, 'brobot')
    await settle()
    expect(kept()).toEqual([])
    expect(told.filter((message) => message.what === 'previous-account')).toEqual([])
  })

  it('back on the account they are on, nobody is left behind any more', async () => {
    const worker = await atWork('the tests')
    switchTo('second@example.com')
    host.providerSetupCompleted(provider)
    await until(() => kept().length === 1)
    expect(kept()).toEqual([worker.id])
    switchTo('first@example.com')
    host.providerSetupCompleted(provider)
    await until(() => kept().length === 0)
  })

  it('with nobody started on the new account yet, a check of the sign-in says whose it is', async () => {
    const sender = await open()
    const worker = await atWork('the tests')
    switchTo('second@example.com')
    expect(kept()).toEqual([])

    // The first message notices the change, and that alone has the app ask.
    await send(sender.id, worker.id, 'a note')
    await until(() => kept().length === 1)
    expect(kept()).toEqual([worker.id])
    expect(provider === 'claude' ? asked : checks).toBe(provider === 'claude' ? 2 : 1)
  })

  it('after a sign-in inside the app it is said at once, with nobody sending or starting', async () => {
    const worker = await atWork('the tests')
    switchTo('second@example.com')
    host.providerSetupCompleted(provider)
    await until(() => kept().length === 1)
    expect(kept()).toEqual([worker.id])
  })

  it('asks once whose a login is, however many start on it', async () => {
    for (let n = 0; n < 4; n++) await atWork('the tests')
    expect(asked).toBe(provider === 'claude' ? 1 : 0)
  })

  it.runIf(provider === 'claude')(
    'nobody is left behind where the same email is named without its organization',
    async () => {
      organization = 'one'
      await atWork('the tests')
      login.token++
      organization = undefined
      await open()
      await until(() => asked === 2)
      await settle()
      expect(kept()).toEqual([])
    },
  )

  it.runIf(provider === 'claude')(
    'a program that never answers holds up no start and leaves nobody named',
    async () => {
      answering = new Promise(() => {})
      const { sessionId } = await host.createSession({ provider, approvalMode: 'auto' }, window)
      await until(() => asked === 1)
      handles[0]!.simulateBackgroundWork({
        running: [{ id: 'task', kind: 'local_bash', description: 'the tests' }],
      })
      switchTo('second@example.com')
      const sender = await host.createSession({ provider, approvalMode: 'auto' }, window)
      await send(sender.sessionId, sessionId, 'a note')
      expect(kept()).toEqual([])
    },
  )

  it.runIf(provider === 'claude')(
    'an answer that comes after the login changed names nobody’s account',
    async () => {
      let answer!: () => void
      answering = new Promise<void>((resolve) => (answer = resolve))
      const { sessionId } = await host.createSession({ provider, approvalMode: 'auto' }, window)
      await until(() => asked === 1)
      handles[0]!.simulateBackgroundWork({
        running: [{ id: 'task', kind: 'local_bash', description: 'the tests' }],
      })
      switchTo('second@example.com')
      answer()
      await open()
      expect(host.resumableSessions().some((row) => row.sessionId === sessionId)).toBe(true)
      expect(kept()).toEqual([])
    },
  )

  it('one that can’t look at its own sign-in, as on a server, is never counted', async () => {
    const there = await atWork('the tests')
    Object.defineProperty(there.handle, 'checkSignIn', { value: undefined })
    const here = await atWork('a build')
    switchTo('second@example.com')
    await open()
    await until(() => kept().length > 0)
    expect(kept()).toEqual([here.id])
  })

  it('one in the middle of a turn is counted only once the turn has ended', async () => {
    const sender = await open()
    const worker = await atWork('the tests')
    worker.handle.holdNextTurn()
    await send(sender.id, worker.id, 'a long one')
    await until(() => worker.handle.status() === 'working')
    switchTo('second@example.com')
    await open()
    await host.checkProviderAuth(provider, 'brobot')
    expect(kept()).toEqual([])
    expect(await host.moveToTheCurrentAccount(connectionOf(worker.id))).toBe(0)

    await worker.handle.interrupt()
    await until(() => kept().length === 1)
    expect(kept()).toEqual([worker.id])
  })

  it('moves each of them once, with what waited for it and what its move stopped', async () => {
    const workers = [await atWork('the tests'), await atWork('a build'), await atWork('a wait')]
    switchTo('second@example.com')
    const sender = await open()
    await send(sender.id, workers[0]!.id, 'read this first')
    await until(() => kept().length === 3)
    const lives = handles.length
    const id = connectionOf(workers[0]!.id)
    expect(host.keptOnThePreviousAccount().map((one) => one.connectionId)).toEqual([id])

    // Reopened one after the other: each counts until it is its turn, and a second press joins.
    const presses = [host.moveToTheCurrentAccount(id), host.moveToTheCurrentAccount(id)]
    expect(kept()).toHaveLength(3)
    const counts = new Set<number>()
    await until(() => counts.add(kept().length).has(0))
    expect(await Promise.all(presses)).toEqual([3, 3])
    expect([...counts].every((n, at, all) => at === 0 || n < all[at - 1]!)).toBe(true)
    expect(kept()).toEqual([])
    await until(() => workers.every((one) => answers(one.id).length === 1))

    expect(handles).toHaveLength(lives + 3)
    for (const [at, command] of ['the tests', 'a build', 'a wait'].entries()) {
      const worker = workers[at]!
      expect(happened(worker.id, 'reopened')).toHaveLength(1)
      const [said] = answers(worker.id)
      expect(said).toContain('The person moved you to the')
      expect(said).toContain(`“${command}”`)
      expect(said?.split('read this first')).toHaveLength(at === 0 ? 2 : 1)
    }
    expect(await host.moveToTheCurrentAccount(id)).toBe(0)
  })

  it('one that asks a person before its turn to move stays, and hears of no move', async () => {
    const [first, second] = [await atWork('the tests'), await atWork('a build')]
    switchTo('second@example.com')
    await open()
    await until(() => kept().length === 2)
    const moving = host.moveToTheCurrentAccount(connectionOf(first.id))
    Object.defineProperty(second.handle, 'status', { value: () => 'waiting_permission' })
    expect(await moving).toBe(1)
    await until(() => answers(first.id).length === 1)
    expect(happened(second.id, 'reopened')).toHaveLength(0)
    expect(JSON.stringify(of(second.id))).not.toContain('The person moved you')
  })

  it('without the press, one moves by itself once its work has ended, and hears of no stop', async () => {
    const worker = await atWork('the tests')
    switchTo('second@example.com')
    const sender = await open()
    await send(sender.id, worker.id, 'read this')
    await until(() => kept().length === 1)
    worker.handle.simulateBackgroundWork({ running: [] })
    await until(() => answers(worker.id).length === 1)
    expect(answers(worker.id)[0]).toContain('read this')
    expect(answers(worker.id)[0]).not.toContain('The person moved you')
    expect(kept()).toEqual([])
  })
})
