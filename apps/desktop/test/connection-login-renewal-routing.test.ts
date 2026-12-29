import type { Provider } from '@brobot2/shared'
import { afterEach, expect, it, vi } from 'vitest'
import { mkdirSync } from 'node:fs'
import { PassThrough } from 'node:stream'
import type { AgentRuntime } from '@brobot2/runtime'
import { createRemoteRuntime, turnOperations } from '@brobot2/runtime/remote'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { RemoteLink } from '@brobot2/shared/remote-link'
import type { ProviderConnection } from '@brobot2/shared'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import type { LoginRenewalOperations } from '@brobot2/runtime/provider-module'
import { deriveProviderHome } from '../src/main/connections/homes'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import { fixtureProviderConfig, neutralHostDeps } from './lib/host-fixture'
import { withADoor } from './helpers/a-door'

const MARKER = 'Fictional renewal fixture fatal error'
let world: AServiceWorld
let host: RuntimeHost
afterEach(async () => {
  await host?.closeAll()
  await world?.cleanUp()
  vi.restoreAllMocks()
})

async function fixture(
  mode: 'sign-in' | 'api-key',
  global: 'saved' | 'throws' | 'unset',
  cause: 'auth' | 'auth_stale' = 'auth',
  marksKey = mode === 'api-key',
  throughTheLocalLink = false,
  onServer = false,
) {
  world = aServiceWorld()
  world.anAgent('fern', 'normal', 'claude')
  const row: ProviderConnection = {
    id: 'fictional-renewal-a',
    provider: 'claude',
    name: 'Fictional renewal A',
    authMethod: mode === 'api-key' ? 'api-key' : 'sign-in',
    credentialSource: mode === 'api-key' ? 'provider-api-key' : 'provider-sign-in',
    enabled: true,
    ...(onServer ? { sshHost: 'fictional-server' } : {}),
  }
  world.db
    .prepare(
      'INSERT INTO provider_connection(id,provider,name,auth_method,credential_source) VALUES(?,?,?,?,?)',
    )
    .run(row.id, row.provider, row.name, row.authMethod, row.credentialSource)
  const keyStatus = vi.fn(() => {
    if (global === 'throws') throw new Error('Fictional unreadable global key status')
    const set = global === 'saved'
    return { provider: 'claude' as const, set, setAt: set ? 123 : null, inUse: set }
  })
  const noKeyOperation = vi.fn((): never => {
    throw new Error('No key operation')
  })
  let afterFailure = false
  let moved = false
  const checkSignIn = vi.fn(async () => moved)
  const order: string[] = []
  const renew = vi.fn<LoginRenewalOperations['renew']>(async () => {
    order.push('renew')
    if (!afterFailure) return 'not-needed'
    moved = true
    return 'renewed'
  })
  // The Claude login this machine holds; a renewal writes a new one.
  let login = 'fictional-login-before-renewal'
  const renewRejected = vi.fn<NonNullable<LoginRenewalOperations['renewRejected']>>(async () => {
    order.push('renewRejected')
    moved = true
    login = 'fictional-login-after-renewal'
    return 'renewed'
  })
  const prepareRenewal = vi.fn<LoginRenewalOperations['prepare']>(async (prepare, runRenewal) => {
    const outcome = await runRenewal()
    return { home: await prepare(), loginRenewed: outcome === 'renewed' }
  })
  const runtime = new FakeRuntime('claude')
  // As the app builds its own host: one link and receiver, and a proxy per prepared launch that
  // carries the login that launch read.
  const toHost = new PassThrough()
  const toApp = new PassThrough()
  const startsOn: unknown[] = []
  turnOperations({
    runtimeFor: (_provider, given) => {
      startsOn.push(given)
      return runtime
    },
    onTheAppsMachine: true,
  }).bind(new RemoteLink(toHost, toApp))
  const appEnd = new RemoteLink(toApp, toHost)
  // The launches the app asked whether their sign-in moved.
  const askedSignIn = new Set<string>()
  const ask = appEnd.ask.bind(appEnd)
  vi.spyOn(appEnd, 'ask').mockImplementation((operation, payload, ...rest) => {
    const call = payload as { key?: string; method?: string }
    if (operation === 'turn.call' && call.method === 'checkSignIn') askedSignIn.add(call.key!)
    return ask(operation, payload, ...rest)
  })
  const facing = (): AgentRuntime => {
    if (!throughTheLocalLink) return runtime
    const read = login
    return createRemoteRuntime('claude', appEnd, {
      onTheAppsMachine: true,
      startsOn: () => ({ apiKey: null, login: read }),
    })
  }
  const sent: [number, string][] = []
  const handles: Awaited<ReturnType<FakeRuntime['start']>>[] = []
  const closed = new Set<Awaited<ReturnType<FakeRuntime['start']>>>()
  const decorate = (handle: Awaited<ReturnType<FakeRuntime['start']>>) => {
    const events = handle.events.bind(handle)
    vi.spyOn(handle, 'events').mockImplementation(async function* () {
      try {
        for await (const event of events()) {
          yield event.type === 'error' && event.fatal && event.message === MARKER
            ? {
                ...event,
                cause,
                ...(marksKey ? { onAKey: true as const } : {}),
                ...(onServer
                  ? { presentation: { message: MARKER, providersWords: true as const } }
                  : {}),
              }
            : onServer && event.type === 'turn' && event.state === 'failed'
              ? { ...event, loginRefused: true as const }
              : event
        }
      } finally {
        closed.add(handle)
      }
    })
    Object.assign(handle, { checkSignIn })
    const index = handles.length
    const send = handle.send.bind(handle)
    vi.spyOn(handle, 'send').mockImplementation(async (text, ...rest) => {
      sent.push([index, text])
      return send(text, ...rest)
    })
    handles.push(handle)
    return handle
  }
  const originalStart = runtime.start.bind(runtime)
  const originalResume = runtime.resume.bind(runtime)
  const start = vi
    .spyOn(runtime, 'start')
    .mockImplementation(async (...args) => decorate(await originalStart(...args)))
  const resume = vi
    .spyOn(runtime, 'resume')
    .mockImplementation(async (...args) => decorate(await originalResume(...args)))
  const prepare = vi.fn<
    (
      provider: Provider,
      profileId: string,
      selected?: ProviderConnection,
    ) => Promise<{ home: string; runtime: AgentRuntime }>
  >(async (provider, profileId) => {
    order.push('prepare')
    const home = deriveProviderHome(world.folder, { provider, profileId })
    mkdirSync(home, { recursive: true })
    return { home, runtime: facing() }
  })
  host = new RuntimeHost(
    withADoor({
      ...neutralHostDeps(() => world.folder),
      store: world.store,
      createRuntime: facing,
      prepareProviderHome: async (provider, profileId) => (await prepare(provider, profileId)).home,
      prepareProviderLaunch: prepare,
      providerHomePath: (provider, profileId) =>
        deriveProviderHome(world.folder, { provider, profileId }),
      connectionFor: () => row,
      loginRenewal: (provider) =>
        provider === 'claude' && !onServer
          ? {
              launchLabel: 'Fictional Claude renewal',
              renew,
              renewRejected,
              prepare: prepareRenewal,
            }
          : undefined,
      apiKeys: {
        status: keyStatus,
        set: noKeyOperation,
        read: noKeyOperation,
        remove: noKeyOperation,
      },
      listProfiles: () => ['brobot', 'fern'],
      resolveCwd: () => world.folder,
      readProviderConfig: fixtureProviderConfig,
      newSessionId: () => 'fictional-renewal-session',
    }),
  )
  const create = () =>
    host.createSession(
      {
        provider: 'claude',
        profileId: 'fern',
        cwd: world.folder,
        approvalMode: 'ask',
        connectionId: row.id,
        model: 'fake-claude-a',
        reasoningEffort: 'medium',
      },
      world.window,
    )
  const clear = () => {
    renew.mockClear()
    renewRejected.mockClear()
    prepareRenewal.mockClear()
    prepare.mockClear()
    keyStatus.mockClear()
    order.length = 0
  }
  const fail = async (id: string) => {
    const handle = handles.at(-1)!
    await host.queueMessage(id, 'Fictional request before login refusal', world.window)
    await vi.waitFor(() =>
      expect(world.store.events(id).some(({ event }) => event.type === 'permission_request')).toBe(
        true,
      ),
    )
    afterFailure = true
    checkSignIn.mockClear()
    handle.simulateError(MARKER, true)
    await vi.waitFor(() => {
      expect(closed.has(handle)).toBe(true)
      expect(
        world.store
          .events(id)
          .some(({ event }) => event.type === 'turn' && event.state === 'failed'),
      ).toBe(true)
    })
  }
  const settled = async (id: string, schedules: boolean) => {
    if (schedules)
      await vi.waitFor(() =>
        expect(
          world.store
            .events(id)
            .flatMap(({ event }) => (event.type === 'work_recovery' ? [event.phase] : []))
            .slice(-2),
        ).toEqual(['pending', expect.not.stringMatching('pending')]),
      )
    else await vi.waitFor(() => expect(world.store.recordedOne(id)?.status).toBe('errored'))
  }
  return {
    row,
    create,
    clear,
    fail,
    settled,
    renew,
    renewRejected,
    prepareRenewal,
    prepare,
    keyStatus,
    noKeyOperation,
    resume,
    start,
    order,
    handles,
    sent,
    startsOn,
    askedSignIn,
    checkSignIn,
    appEnd,
    move: () => {
      moved = true
    },
  }
}

it.each(['auth', 'auth_stale'] as const)(
  'a server-owned %s failure never schedules desktop sign-in recovery',
  async (cause) => {
    const f = await fixture('sign-in', 'unset', cause, false, false, true)
    const { sessionId } = await f.create()
    f.clear()
    await f.fail(sessionId)
    await f.settled(sessionId, false)
    // It is recorded as waiting for the person; nothing is tried.
    expect(
      world.store
        .events(sessionId)
        .flatMap(({ event }) => (event.type === 'work_recovery' ? [event.phase] : [])),
    ).toEqual(['declined'])
    expect(f.checkSignIn).not.toHaveBeenCalled()
    expect(f.renewRejected).not.toHaveBeenCalled()
    expect(f.renew).not.toHaveBeenCalled()
    expect(f.resume).not.toHaveBeenCalled()
  },
)

for (const mode of ['sign-in', 'api-key'] as const) {
  for (const global of ['saved', 'throws', 'unset'] as const) {
    for (const opening of ['fresh', 'resume'] as const) {
      it(`${mode}/${global}: ${opening} preparation renews only its selected login mode`, async () => {
        const f = await fixture(mode, global)
        const created = await f.create()
        if (opening === 'resume') {
          await host.close(created.sessionId, world.window)
          f.clear()
          await host.resumeSession(created.sessionId, world.window)
        }
        const expected = mode === 'sign-in'
        expect(f.renew).toHaveBeenCalledTimes(expected ? 1 : 0)
        expect(f.prepareRenewal).toHaveBeenCalledTimes(expected ? 1 : 0)
        expect(f.order[0]).toBe(expected ? 'renew' : 'prepare')
        if (expected) expect(f.order.indexOf('renew')).toBeLessThan(f.order.indexOf('prepare'))
        expect(f.keyStatus).not.toHaveBeenCalled()
        expect(f.noKeyOperation).not.toHaveBeenCalled()
        expect(f.prepare.mock.calls.at(-1)?.[2]).toBe(f.row)
        expect(world.store.connectionOf(created.sessionId)).toBe(f.row.id)
      })
    }
    for (const cause of ['auth', 'auth_stale'] as const) {
      it(`${mode}/${global}: fatal ${cause} settles the actual turn before its mode-specific renewal decision`, async () => {
        const f = await fixture(mode, global, cause)
        const created = await f.create()
        f.clear()
        await f.fail(created.sessionId)
        const expected = mode === 'sign-in'
        await f.settled(created.sessionId, expected || cause === 'auth_stale')
        expect(f.renewRejected).toHaveBeenCalledTimes(expected ? 1 : 0)
        expect(f.resume).toHaveBeenCalledTimes(expected ? 1 : 0)
        expect(
          world.store.events(created.sessionId).some(({ event }) => event.type === 'reopened'),
        ).toBe(expected)
        if (!expected) expect(f.renew).not.toHaveBeenCalled()
        expect(f.keyStatus).not.toHaveBeenCalled()
        expect(f.noKeyOperation).not.toHaveBeenCalled()
        expect(world.store.connectionOf(created.sessionId)).toBe(f.row.id)
      })
    }
  }
}

it('an API-key row alone prevents rejected-login renewal when the provider omits onAKey', async () => {
  const f = await fixture('api-key', 'unset', 'auth', false)
  const created = await f.create()
  f.clear()
  await f.fail(created.sessionId)
  await f.settled(created.sessionId, false)
  expect(f.renewRejected).not.toHaveBeenCalled()
  expect(f.renew).not.toHaveBeenCalled()
  expect(f.resume).not.toHaveBeenCalled()
  expect(f.keyStatus).not.toHaveBeenCalled()
  expect(f.noKeyOperation).not.toHaveBeenCalled()
  expect(world.store.recordedOne(created.sessionId)?.status).toBe('errored')
  expect(world.store.connectionOf(created.sessionId)).toBe(f.row.id)
  expect(world.store.events(created.sessionId).some(({ event }) => event.type === 'reopened')).toBe(
    false,
  )
})

it('through the local link, a turn refused for an expired login is renewed and its conversation resumed on the new login, with the words sent once', async () => {
  const f = await fixture('sign-in', 'unset', 'auth', false, true)
  const created = await f.create()
  const id = created.sessionId
  f.clear()
  await f.fail(id)
  const events = () => world.store.events(id).map(({ event }) => event)
  const afterReopen = () => events().slice(events().findIndex((event) => event.type === 'reopened'))
  // It runs again, and its cut turn waits for the person.
  await vi.waitFor(() =>
    expect(
      afterReopen().some((event) => event.type === 'work_recovery' && event.phase === 'declined'),
    ).toBe(true),
  )

  expect(f.renewRejected).toHaveBeenCalledTimes(1)
  expect(f.resume).toHaveBeenCalledTimes(1)
  // The same provider thread, resumed: not a new conversation.
  const started = events().find((event) => event.type === 'session' && event.state === 'started')
  const resumed = afterReopen().find(
    (event) => event.type === 'session' && event.state === 'resumed',
  )
  expect((resumed as { ref?: { sessionId: string } }).ref?.sessionId).toBe(
    (started as { ref?: { sessionId: string } }).ref?.sessionId,
  )
  // The resumed launch started on the renewed login, read by the app and carried as a value.
  const logins = f.startsOn.map((given) => (given as { login?: string }).login)
  expect(logins[0]).toBe('fictional-login-before-renewal')
  expect(logins.at(-1)).toBe('fictional-login-after-renewal')
  // The person's words went in once, to the first program, and were not sent again.
  expect(f.sent.map(([handle]) => handle)).toEqual([0])
  expect(f.sent[0]![1]).toContain('Fictional request before login refusal')
  expect(world.store.recordedOne(id)?.status).not.toBe('errored')
  // Once the reopen is decided the app lets go of the closed launch, and its host stops answering.
  const [closedLaunch] = f.askedSignIn
  expect(closedLaunch).toBeDefined()
  await vi.waitFor(() =>
    expect(
      f.appEnd.ask('turn.call', { key: closedLaunch, method: 'checkSignIn', args: [] }),
    ).rejects.toThrow('The server conversation is gone.'),
  )
})
