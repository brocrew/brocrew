import { once } from 'node:events'
import { expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { phoneClient } from '../src/renderer/src/client-provider/phone'
import type { ClientApi } from '../src/shared/client-api'
import type {
  CreateSessionInput,
  ProvidersChangedMessage,
  RuntimeCommand,
  RuntimeCommandResult,
} from '../src/shared/runtime-ipc'
import { servePhoneOver } from './helpers/phone-fixtures'
import { createdSession } from './lib/created-session'
import { RecordingSink } from './lib/host-fixture'

it('uses the desktop commands and provider notices for the phone conversation form', async () => {
  const input = {
    provider: 'claude',
    profileId: 'fern',
    connectionId: 'claude:api-key',
    model: 'fictional-sonnet',
  } satisfies CreateSessionInput
  const session = createdSession({
    provider: input.provider,
    profileId: input.profileId,
    connectionId: input.connectionId,
  })
  session.settings = { ...session.settings, model: input.model }
  const createSession = vi.fn(async () => session)
  const afterALaunch = vi.fn<RuntimeHost['afterALaunch']>().mockResolvedValue(undefined)
  const kind = {
    id: 'api-key',
    label: 'API key',
    fields: [{ name: 'key', label: 'Key', secret: true }],
    actions: ['replace-key'],
    signIn: false,
    attention: { absent: 'Missing', stale: 'Expired' },
  } as const satisfies RuntimeCommandResult<'connectionKinds'>[number]
  const view = {
    id: input.connectionId,
    provider: input.provider,
    kind: kind.id,
    name: 'Fictional connection',
    status: { state: 'usable', expiresAt: null },
  } as const satisfies RuntimeCommandResult<'connectionViews'>[number]
  const launchChoices = {
    list: {
      provider: input.provider,
      models: [],
      notAsked: null,
      lastPicked: null,
      startsOn: null,
      standIn: null,
    },
    auth: { state: 'usable', login: 'api-key', loginBehindTheKey: true, expiresAt: null },
    ready: true,
    defaultConnectionId: input.connectionId,
    defaultModel: { model: input.model, effort: null },
    defaultModelToSend: null,
  } as const satisfies RuntimeCommandResult<'providerLaunchChoices'>
  const identities = {
    identities: [],
    foldersWithoutARow: [],
    use: [],
    defaultApprovalMode: 'ask',
    externalMcpServers: [],
  } as const satisfies RuntimeCommandResult<'agentIdentities'>
  const connections = [
    {
      id: view.id,
      provider: view.provider,
      name: view.name,
      authMethod: 'api-key',
      credentialSource: 'provider-api-key',
      enabled: true,
    },
  ] as const satisfies RuntimeCommandResult<'providerConnections'>
  const resolve = {
    profileId: input.profileId,
    askedProvider: input.provider,
    askedConnectionId: input.connectionId,
    providers: [{ provider: input.provider, ready: true }],
  }
  const resolved = {
    provider: input.provider,
    pickerProvider: input.provider,
    connectionId: input.connectionId,
    readiness: resolve.providers,
  }
  const resolveProviderLaunch = vi.fn(() => resolved)
  const addHandAddedModel = vi.fn(async () => [input.model])
  const deleteHandAddedModel = vi.fn(async () => [])
  const setDefaultApprovalMode = vi.fn(() => ({ defaultApprovalMode: 'auto' as const }))
  const noteUserCommand = vi.fn()
  const close = vi.fn(async () => {})
  const host = {
    closing: false,
    createSession,
    afterALaunch,
    providerLaunchChoices: () => launchChoices,
    connectionReads: () => ({ kinds: () => [kind], list: () => [view] }),
    agentIdentities: () => identities,
    providerConnections: () => connections,
    resolveProviderLaunch,
    addHandAddedModel,
    deleteHandAddedModel,
    setDefaultApprovalMode,
    noteUserCommand,
    close,
  }
  const mac = await servePhoneOver(host)
  const scan = new URL(mac.scanUrl)
  const network = globalThis.fetch
  let socket: WebSocket | undefined

  try {
    const paired = await network(new URL('/api/pair', scan), {
      method: 'POST',
      headers: { Origin: scan.origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ scan: scan.hash.slice(1) }),
    })
    expect(paired.status).toBe(204)
    const cookie = paired.headers.getSetCookie()[0]!.split(';')[0]!
    vi.stubGlobal('location', { href: scan.href })
    vi.stubGlobal('WebSocket', function PhoneSocket(url: URL) {
      const opened = new WebSocket(url, { headers: { Origin: scan.origin, Cookie: cookie } })
      socket = opened
      return opened
    })
    vi.stubGlobal('fetch', (path: string, init: RequestInit) => {
      const headers = new Headers(init.headers)
      headers.set('Origin', scan.origin)
      headers.set('Cookie', cookie)
      return network(new URL(path, scan), { ...init, headers })
    })

    const phone = phoneClient()
    const sessions: Partial<ClientApi['sessions']> = phone.client.sessions
    expect(sessions.createSession).toBeTypeOf('function')
    phone.subscribe({
      ready() {},
      moved() {},
      states() {},
      theme() {},
      isCurrent: () => true,
      closed() {},
    })
    await once(socket!, 'message', { signal: AbortSignal.timeout(5_000) })

    expect(await sessions.createSession!(input)).toEqual(session)
    expect(createSession).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining(input),
      expect.objectContaining({ aPersonIsBehindIt: true }),
    )
    expect(afterALaunch).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ aPersonIsBehindIt: true }),
      {
        kind: 'conversation',
        asked: expect.objectContaining({ kind: 'createSession', ...input }),
        started: session,
      },
    )

    const { provider, profileId, connectionId } = input
    const read = { provider, profileId, connectionId }
    const queries: RuntimeCommand[] = [
      { kind: 'providerLaunchChoices', ...read },
      { kind: 'connectionKinds', provider },
      { kind: 'connectionViews', provider },
      { kind: 'agentIdentities' },
    ]
    const desktopSink = new RecordingSink()
    const desktop = await Promise.all(
      queries.map((query) =>
        executeRuntimeCommand(host as unknown as RuntimeHost, desktopSink, query),
      ),
    )
    expect(desktop).toEqual([launchChoices, [kind], [view], identities])
    const phoneReads = await Promise.all([
      phone.client.providerLaunchChoices(read),
      phone.client.connectionKinds(provider),
      phone.client.connectionViews(provider),
      phone.client.agents.agentIdentities(),
    ])
    expect(phoneReads).toEqual(desktop)

    const form: Partial<Omit<ClientApi, 'agents' | 'sessions' | 'screen'>> = phone.client
    const agents: Partial<ClientApi['agents']> = phone.client.agents
    expect(form).toEqual(
      expect.objectContaining({
        resolveProviderLaunch: expect.any(Function),
        providerConnections: expect.any(Function),
        addHandAddedModel: expect.any(Function),
        deleteHandAddedModel: expect.any(Function),
        onProvidersChanged: expect.any(Function),
      }),
    )
    expect(await form.resolveProviderLaunch!(resolve)).toEqual(resolved)
    expect(resolveProviderLaunch).toHaveBeenCalledExactlyOnceWith({
      kind: 'resolveProviderLaunch',
      ...resolve,
    })
    expect(await form.providerConnections!()).toEqual(connections)
    const model = { provider, model: input.model }
    expect(await form.addHandAddedModel!(model)).toEqual([input.model])
    expect(addHandAddedModel).toHaveBeenCalledExactlyOnceWith(provider, input.model)
    expect(await form.deleteHandAddedModel!(model)).toEqual([])
    expect(deleteHandAddedModel).toHaveBeenCalledExactlyOnceWith(provider, input.model)
    expect(await agents.setDefaultApprovalMode!({ mode: 'auto' })).toEqual({
      defaultApprovalMode: 'auto',
    })
    expect(setDefaultApprovalMode).toHaveBeenCalledExactlyOnceWith('auto')
    await sessions.close!({ sessionId: session.sessionId })
    const person = expect.objectContaining({ aPersonIsBehindIt: true })
    expect(noteUserCommand).toHaveBeenCalledExactlyOnceWith(session.sessionId, 'closed', person)
    expect(close).toHaveBeenCalledExactlyOnceWith(session.sessionId, person)

    const heard = vi.fn()
    const unsubscribe = form.onProvidersChanged!(heard)
    const providerChange = { what: 'connections', provider } satisfies ProvidersChangedMessage
    const publishProviderChange = async () => {
      const received = once(socket!, 'message', { signal: AbortSignal.timeout(5_000) })
      mac.publish({ kind: 'providers', message: providerChange })
      await received
    }
    await publishProviderChange()
    unsubscribe()
    await publishProviderChange()
    expect(heard).toHaveBeenCalledExactlyOnceWith(providerChange)
  } finally {
    socket?.terminate()
    vi.unstubAllGlobals()
    await mac.stop()
  }
})
