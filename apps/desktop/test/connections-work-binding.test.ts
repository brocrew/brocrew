import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { resolveProviderConnection } from '../src/main/connections/records'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import type { RuntimeHostDeps } from '../src/main/runtime/runtime-host'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import { join } from 'node:path'
import { withADoor } from './helpers/a-door'
import { dispatchState } from './helpers/dispatch-state'

let world: AServiceWorld
let keySaved: boolean

beforeEach(() => {
  world = aServiceWorld()
  keySaved = true
})
afterEach(async () => world.cleanUp())

function connectedHost() {
  const host = world.aHost()
  const deps = Reflect.get(host, 'deps') as RuntimeHostDeps
  deps.door = withADoor({
    ...deps,
    connectionFor: (provider, connectionId) =>
      resolveProviderConnection(world.db, { provider, connectionId, keySaved }),
  }).door
  return host
}

const openCaller = async (host: ReturnType<typeof connectedHost>): Promise<string> => {
  const { sessionId } = await host.createSession(
    {
      profileId: 'moss',
      provider: 'claude',
      connectionId: 'claude:sign-in',
      model: 'fake-claude-a',
      reasoningEffort: 'medium',
      cwd: world.folder,
    },
    world.window,
  )
  return sessionId
}

const choice = (provider: Provider, auth = 'sign-in') => ({
  connectionId: `${provider}:${auth}`,
  model: `fake-${provider}-a`,
  effort: 'medium',
})

function boundState() {
  return {
    ...dispatchState(world),
    profiles: world.db.prepare('SELECT * FROM profile_execution').all(),
  }
}

for (const provider of ['claude', 'codex'] as const satisfies readonly Provider[]) {
  for (const different of [false, true]) {
    it(`${provider}: overlapping gives ${different ? 'different' : 'the same'} connections stay on explicitly separate new jobs`, async () => {
      world.anAgent('fern', 'normal', provider)
      world.anAgent('moss', 'nothing kept')
      const host = connectedHost()
      const caller = await openCaller(host)
      let release!: () => void
      world.startsWait = new Promise<void>((resolve) => {
        release = resolve
      })
      const first = world.gives(host, caller, 'fern', choice(provider))
      try {
        await vi.waitFor(() =>
          expect(world.preparedIn.some((home) => home.endsWith(join('fern', provider)))).toBe(true),
        )
        const second = world.gives(
          host,
          caller,
          'fern',
          choice(provider, different ? 'api-key' : 'sign-in'),
        )
        release()
        const [one, two] = await Promise.all([first, second])
        expect(one.ok).toBe(true)
        expect(two.ok).toBe(true)
        if (!one.ok || !two.ok) throw new Error('The fictional gives must be accepted')
        expect(two.owner).not.toBe(one.owner)
        expect(world.store.connectionOf(one.owner)).toBe(`${provider}:sign-in`)
        expect(world.store.connectionOf(two.owner)).toBe(
          `${provider}:${different ? 'api-key' : 'sign-in'}`,
        )
        expect(world.startedAs.filter((profile) => profile === 'fern')).toHaveLength(2)
      } finally {
        release()
        await first
      }
    })
  }

  it(`${provider}: a new job selects its connection and continuing each job keeps the recorded route`, async () => {
    world.anAgent('fern', 'normal', provider)
    world.anAgent('moss', 'nothing kept')
    const host = connectedHost()
    const caller = await openCaller(host)
    const first = await world.gives(host, caller, 'fern', choice(provider))
    expect(first.ok).toBe(true)
    if (!first.ok) throw new Error(first.refusal.reason)
    expect(world.store.connectionOf(first.owner)).toBe(`${provider}:sign-in`)

    const selected = await world.gives(host, caller, 'fern', choice(provider, 'api-key'))
    expect(selected.ok).toBe(true)
    if (!selected.ok) throw new Error(selected.refusal.reason)
    expect(selected.owner).not.toBe(first.owner)
    expect(world.store.connectionOf(selected.owner)).toBe(`${provider}:api-key`)
    expect(world.store.connectionOf(first.owner)).toBe(`${provider}:sign-in`)

    const repeated = await world.gives(host, caller, 'fern', {
      to: selected.owner,
      connectionId: `${provider}:api-key`,
    })
    expect(repeated).toMatchObject({ ok: true, owner: selected.owner })
    const ordinary = await world.gives(host, caller, 'fern', { to: first.owner })
    expect(ordinary).toMatchObject({ ok: true, owner: first.owner })
    expect(world.store.connectionOf(first.owner)).toBe(`${provider}:sign-in`)
  })

  for (const auth of ['sign-in', 'api-key']) {
    it(`${provider}: a first service give records its named ${auth} connection`, async () => {
      world.anAgent('fern', 'service', provider)
      world.anAgent('moss', 'nothing kept')
      const host = connectedHost()
      const caller = await openCaller(host)
      const selected = choice(provider, auth)
      const given = await world.gives(host, caller, 'fern', selected)
      expect(given.ok).toBe(true)
      if (!given.ok) throw new Error(given.refusal.reason)
      expect(world.store.connectionOf(given.owner)).toBe(selected.connectionId)
      keySaved = false
      expect(world.store.connectionOf(given.owner)).toBe(selected.connectionId)
    })
  }

  it(`${provider}: an existing service follows the picker: another connection here moves it`, async () => {
    keySaved = false
    world.anAgent('fern', 'service', provider)
    world.anAgent('moss', 'nothing kept')
    const host = connectedHost()
    const caller = await openCaller(host)
    const first = await world.gives(host, caller, 'fern', choice(provider))
    expect(first.ok).toBe(true)
    if (!first.ok) throw new Error(first.refusal.reason)
    await vi.waitFor(() =>
      expect(world.store.connectionOf(first.owner)).toBe(`${provider}:sign-in`),
    )
    keySaved = true
    const given = await world.gives(host, caller, 'fern', { connectionId: `${provider}:api-key` })
    expect(given).toMatchObject({ ok: true, owner: first.owner })
    expect(world.store.connectionOf(first.owner)).toBe(`${provider}:api-key`)
  })

  it(`${provider}: a give naming another connection on this computer moves a started conversation to it`, async () => {
    world.anAgent('fern', 'normal', provider)
    world.anAgent('moss', 'nothing kept')
    const host = connectedHost()
    const caller = await openCaller(host)
    const first = await world.gives(host, caller, 'fern', choice(provider))
    expect(first.ok).toBe(true)
    if (!first.ok) throw new Error(first.refusal.reason)
    await vi.waitFor(() => expect(world.sent.filter((turn) => turn.as === 'fern')).toHaveLength(1))
    await host.respondPermission(first.owner, 'turn_1_perm', { outcome: 'allow' }, world.window)
    const finish = agentToolsFor(host, first.owner).tools.find(
      (entry) => entry.name === 'reply_to_parent',
    )!
    await finish.call({ piece: first.label, outcome: 'done', summary: 'Done.' })
    const moved = await world.gives(host, caller, 'fern', {
      to: first.owner,
      ...choice(provider, 'api-key'),
    })
    expect(moved).toMatchObject({ ok: true, owner: first.owner })
    expect(Reflect.get(moved, 'connectionNotice')).toBe(
      `The conversation moves to ${provider}:api-key from its next turn.`,
    )
    expect(world.store.connectionOf(first.owner)).toBe(`${provider}:api-key`)
    await vi.waitFor(() => expect(world.sent.filter((turn) => turn.as === 'fern')).toHaveLength(2))
    expect(world.resumesAsked).toBeGreaterThan(0)
    expect(world.store.connectionOf(first.owner)).toBe(`${provider}:api-key`)
  })

  it(`${provider}: a move that names no model carries the pair, and the new list must hold it`, async () => {
    world.anAgent('fern', 'normal', provider)
    world.anAgent('moss', 'nothing kept')
    world.store.setDefaultApprovalMode('auto')
    const host = connectedHost()
    const caller = await openCaller(host)
    const first = await world.gives(host, caller, 'fern', choice(provider))
    expect(first.ok).toBe(true)
    if (!first.ok) throw new Error(first.refusal.reason)
    await vi.waitFor(() => expect(world.sent.filter((turn) => turn.as === 'fern')).toHaveLength(1))
    await host.respondPermission(first.owner, 'turn_1_perm', { outcome: 'allow' }, world.window)
    const finish = agentToolsFor(host, first.owner).tools.find(
      (entry) => entry.name === 'reply_to_parent',
    )!
    await finish.call({ piece: first.label, outcome: 'done', summary: 'Done.' })

    await host.close(first.owner, world.window)
    world.store.setModel(first.owner, 'carried-but-unlisted')
    const before = boundState()
    const refused = await world.gives(host, caller, 'fern', {
      to: first.owner,
      connectionId: `${provider}:api-key`,
    })
    expect(refused).toMatchObject({ ok: false, refusal: { rail: 'name-the-connection-and-model' } })
    expect(boundState()).toEqual(before)
    expect(world.store.connectionOf(first.owner)).toBe(`${provider}:sign-in`)

    world.store.setModel(first.owner, `fake-${provider}-a`)
    const moved = await world.gives(host, caller, 'fern', {
      to: first.owner,
      connectionId: `${provider}:api-key`,
    })
    expect(moved).toMatchObject({ ok: true, owner: first.owner })
    expect(world.store.connectionOf(first.owner)).toBe(`${provider}:api-key`)
    expect(world.store.whatItRunsOn(first.owner)?.model).toBe(`fake-${provider}-a`)
  })

  it(`${provider}: a move whose brief could not be queued is undone`, async () => {
    world.anAgent('fern', 'normal', provider)
    world.anAgent('moss', 'nothing kept')
    world.store.setDefaultApprovalMode('auto')
    const host = connectedHost()
    const caller = await openCaller(host)
    const first = await world.gives(host, caller, 'fern', choice(provider))
    expect(first.ok).toBe(true)
    if (!first.ok) throw new Error(first.refusal.reason)
    await vi.waitFor(() => expect(world.sent.filter((turn) => turn.as === 'fern')).toHaveLength(1))
    await host.respondPermission(first.owner, 'turn_1_perm', { outcome: 'allow' }, world.window)
    const finish = agentToolsFor(host, first.owner).tools.find(
      (entry) => entry.name === 'reply_to_parent',
    )!
    await finish.call({ piece: first.label, outcome: 'done', summary: 'Done.' })

    vi.spyOn(Reflect.get(host, 'queuedDeliveries'), 'queueAs').mockRejectedValueOnce(
      new Error('the brief could not be queued'),
    )
    await expect(
      world.gives(host, caller, 'fern', { to: first.owner, ...choice(provider, 'api-key') }),
    ).rejects.toThrow('the brief could not be queued')
    expect(world.store.connectionOf(first.owner)).toBe(`${provider}:sign-in`)
  })

  it(`${provider}: a give naming a server for a conversation on this computer is refused with its reason`, async () => {
    world.anAgent('fern', 'normal', provider)
    world.anAgent('moss', 'nothing kept')
    world.db
      .prepare(
        'INSERT INTO provider_connection(id, provider, name, auth_method, credential_source, ssh_host) VALUES(?,?,?,?,?,?)',
      )
      .run('fern-box', provider, 'Fern box', 'sign-in', 'provider-sign-in', 'build-box')
    const host = connectedHost()
    const caller = await openCaller(host)
    const first = await world.gives(host, caller, 'fern', choice(provider))
    expect(first.ok).toBe(true)
    if (!first.ok) throw new Error(first.refusal.reason)
    const before = boundState()
    const refused = await world.gives(host, caller, 'fern', {
      to: first.owner,
      ...choice(provider),
      connectionId: 'fern-box',
    })
    expect(refused).toMatchObject({
      ok: false,
      refusal: { rail: 'malformed-request', reason: 'That conversation stays on its machine.' },
    })
    expect(boundState()).toEqual(before)
    expect(world.store.connectionOf(first.owner)).toBe(`${provider}:sign-in`)
  })
  for (const service of [false, true]) {
    for (const disabled of [false, true]) {
      it(`${provider}: give_work refuses ${disabled ? 'a disabled' : 'an unknown'} connection for ${service ? 'a service' : 'a new normal conversation'} before any dispatch`, async () => {
        world.anAgent('fern', service ? 'service' : 'normal', provider)
        world.anAgent('moss', 'nothing kept')
        const host = connectedHost()
        const caller = await openCaller(host)
        if (disabled)
          world.db
            .prepare('UPDATE provider_connection SET enabled=0 WHERE id=?')
            .run(`${provider}:sign-in`)
        const before = boundState()
        const tool = agentToolsFor(host, caller).tools.find((entry) => entry.name === 'give_work')!
        const result = await tool.call({
          profile: 'fern',
          provider,
          model: `fake-${provider}-a`,
          ...(service ? {} : { to: 'new', conversation_title: 'Fictional job' }),
          title: 'Fictional refusal proof',
          brief: 'Return a fictional result.',
          definition_of_done: 'The result is recorded.',
          connectionId: disabled ? `${provider}:sign-in` : 'missing-fern-connection',
        })
        expect(result.structured).toMatchObject({
          outcome: 'refused',
          rail: 'malformed-request',
          detail: { problems: ['The selected connection is unavailable'] },
        })
        expect(result.text).toContain('The selected connection is unavailable')
        expect(boundState()).toEqual(before)
        expect(world.startedAs.filter((profile) => profile === 'fern')).toEqual([])
        expect(world.sent.filter((turn) => turn.as === 'fern')).toEqual([])
      })
    }

    it(`${provider}: give_work preserves an unexpected ${service ? 'service' : 'fresh'} resolver error without dispatch`, async () => {
      world.anAgent('fern', service ? 'service' : 'normal', provider)
      world.anAgent('moss', 'nothing kept')
      const host = connectedHost()
      const caller = await openCaller(host)
      const error = new TypeError('Fictional give connection lookup failed')
      const deps = Reflect.get(host, 'deps') as RuntimeHostDeps
      deps.door = withADoor({
        ...deps,
        connectionFor: (name, connectionId) => {
          if (connectionId !== undefined) throw error
          return resolveProviderConnection(world.db, { provider: name, keySaved })
        },
      }).door
      const before = boundState()
      const tool = agentToolsFor(host, caller).tools.find((entry) => entry.name === 'give_work')!
      await expect(
        tool.call({
          profile: 'fern',
          provider,
          model: `fake-${provider}-a`,
          ...(service ? {} : { to: 'new', conversation_title: 'Fictional job' }),
          title: 'Fictional resolver proof',
          brief: 'Return a fictional result.',
          definition_of_done: 'The result is recorded.',
          connectionId: `${provider}:sign-in`,
        }),
      ).rejects.toBe(error)
      expect(boundState()).toEqual(before)
      expect(world.sent.filter((turn) => turn.as === 'fern')).toEqual([])
    })
  }
}
