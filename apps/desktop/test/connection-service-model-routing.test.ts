import { afterEach, expect, it, vi } from 'vitest'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { ModelChoice } from '@brobot2/runtime'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import type { GiveOutcome, RuntimeHost } from '../src/main/runtime/runtime-host'
import type { ConnectionView } from '../src/shared/connection-views'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'

let world: AServiceWorld
let host: RuntimeHost
afterEach(async () => {
  await world?.cleanUp()
  vi.restoreAllMocks()
})

function accepted(answer: GiveOutcome): Extract<GiveOutcome, { ok: true }> {
  if (!answer.ok) throw new Error(answer.refusal.reason)
  return answer
}

function fixture(provider: Provider, connectionId: string | null) {
  world = aServiceWorld()
  const service = world.anAgent('fern', 'service', provider)
  world.anAgent('caller', 'nothing kept')
  world.store.setDefaultApprovalMode('auto')
  const row = (p: Provider, id: string): ProviderConnection => ({
    id,
    provider: p,
    name: id,
    authMethod: id.endsWith(':api-key') ? 'api-key' : 'sign-in',
    credentialSource: id.endsWith(':api-key') ? 'provider-api-key' : 'provider-sign-in',
    enabled: true,
  })
  for (const id of ['endpoint-a', 'endpoint-b', `${provider}:sign-in`, `${provider}:api-key`]) {
    const value = row(provider, id)
    world.db
      .prepare(
        'INSERT OR IGNORE INTO provider_connection(id, provider, name, auth_method, credential_source) VALUES(?,?,?,?,?)',
      )
      .run(id, provider, value.name, value.authMethod, value.credentialSource)
  }
  const home = vi.fn((p: Provider, profile?: string) => {
    const path = join(world.folder, 'provider-homes', profile ?? 'default', p)
    world.preparedIn.push(path)
    mkdirSync(path, { recursive: true })
    return path
  })
  const models = vi.fn(
    async (_p: Provider, _context: unknown, connectionId?: string): Promise<ModelChoice[]> => {
      const a = connectionId === 'endpoint-a'
      return [
        {
          id: a ? 'model-a' : 'model-legacy',
          label: 'Default',
          isDefault: true,
          efforts: [{ id: 'medium', label: 'Medium' }],
          defaultEffort: 'medium',
        },
        {
          id: 'shared-model',
          label: 'Shared',
          efforts: a
            ? [{ id: 'medium', label: 'Medium' }]
            : [
                { id: 'medium', label: 'Medium' },
                { id: 'high', label: 'High' },
              ],
          defaultEffort: 'medium',
        },
        {
          id: 'person-model',
          label: 'Personal',
          efforts: [{ id: 'medium', label: 'Medium' }],
          defaultEffort: 'medium',
        },
      ]
    },
  )
  host = world.aHost({
    listProfiles: () => ['brobot', 'fern', 'caller'],
    ...(connectionId === null
      ? {}
      : { connectionFor: (p: Provider, id?: string | null) => row(p, id ?? `${p}:sign-in`) }),
    prepareProviderHome: home,
    modelRows: models,
    launchesPerConnection: true,
  })
  return service
}

it('lists cold models by connection and skips connections known to be unavailable', async () => {
  fixture('codex', 'endpoint-a')
  expect(world.store.setAgentProvider('fern', null)).toBe(true)
  const caller = await world.aPersonOpens(host, 'caller')
  const connection = (id: string, status: ConnectionView['status']): ConnectionView => ({
    id,
    status,
    name: id,
    provider: 'codex',
    kind: 'subscription',
  })
  vi.spyOn(host.connectionReads(), 'list').mockReturnValue([
    connection('endpoint-a', { state: 'usable', expiresAt: null }),
    connection('endpoint-b', { state: 'usable', expiresAt: null }),
    connection('codex:api-key', { state: 'absent', reason: 'No key has been saved.' }),
    connection('codex:sign-in', { state: 'stale', reason: 'The sign-in expired.' }),
  ])
  const reads = world.listedOn.length

  const answer = await world.gives(host, caller, 'fern')

  expect(answer).toMatchObject({
    ok: false,
    refusal: {
      rail: 'name-the-connection-and-model',
      detail: {
        models: [
          expect.stringContaining('endpoint-a (endpoint-a): model-a'),
          expect.stringContaining('endpoint-b (endpoint-b): model-legacy'),
        ],
        modelListProblems: [
          expect.stringContaining('codex:api-key'),
          expect.stringContaining('codex:sign-in'),
        ],
      },
    },
  })
  expect(world.listedOn.slice(reads)).toEqual(['codex', 'codex'])
})

it('rolls back an older service’s first give when its named model cannot be written', async () => {
  const service = fixture('codex', 'endpoint-a')
  const caller = await world.aPersonOpens(host, 'caller')
  const unbound = world.kept(service.id)
  const before = world.conversationsRecorded()
  const pair = { connectionId: 'endpoint-b', model: 'shared-model', effort: 'high' }
  const write = vi
    .spyOn(world.store, 'recordGive')
    .mockImplementationOnce((_piece, _ordinal, event) => {
      expect(event.asked).toEqual({ model: pair.model, effort: pair.effort })
      throw new Error('the model write failed')
    })

  await expect(world.gives(host, caller, 'fern', pair)).rejects.toThrow('the model write failed')
  expect(write).toHaveBeenCalledOnce()
  expect(world.kept(service.id)).toEqual(unbound)
  expect(world.conversationsRecorded()).toBe(before)
  expect(world.store.piecesGivenBy(caller)).toEqual([])

  const given = accepted(await world.gives(host, caller, 'fern', pair))
  expect(world.kept(service.id)?.serviceConversation).toBe(given.owner)
  expect(world.conversationsRecorded()).toBe(before + 1)
  expect(world.store.connectionOf(given.owner)).toBe(pair.connectionId)
  expect(world.store.whatItRunsOn(given.owner)).toMatchObject({
    model: pair.model,
    reasoningEffort: pair.effort,
  })
  await vi.waitFor(() =>
    expect(world.sent.find((turn) => turn.as === 'fern')).toMatchObject({
      model: pair.model,
      effort: pair.effort,
    }),
  )
})

it('records a stopped service’s first named pair with its accepted piece', async () => {
  fixture('codex', 'endpoint-a')
  const caller = await world.aPersonOpens(host, 'caller')
  world.startsFail = true
  const initial = accepted(
    await world.gives(host, caller, 'fern', { connectionId: 'endpoint-a', model: 'model-a' }),
  )
  const service = initial.owner
  await vi.waitFor(() =>
    expect(world.ledger(service)).toContainEqual(
      expect.objectContaining({ type: 'message_unqueued', reason: 'abandoned' }),
    ),
  )
  world.startsFail = false
  world.store.setModel(service, null)
  world.store.setReasoningEffort(service, null)
  world.store.setReportedModel(service, null, null)

  expect(await world.gives(host, caller, 'fern')).toMatchObject({
    ok: false,
    refusal: { rail: 'name-the-connection-and-model' },
  })
  const pair = { connectionId: 'endpoint-b', model: 'shared-model', effort: 'high' }
  vi.spyOn(world.store, 'setReasoningEffort').mockImplementationOnce(() => {
    throw new Error('the effort write failed')
  })
  await expect(world.gives(host, caller, 'fern', pair)).rejects.toThrow('the effort write failed')
  expect(world.store.connectionOf(service)).toBe('endpoint-a')
  expect(world.store.whatItRunsOn(service)?.model).toBeNull()
  expect(world.store.piecesGivenBy(caller)).toHaveLength(1)

  const acceptedOnRetry = accepted(await world.gives(host, caller, 'fern', pair))
  expect(acceptedOnRetry.owner).toBe(service)
  expect(world.store.connectionOf(service)).toBe(pair.connectionId)
  expect(world.store.whatItRunsOn(service)).toMatchObject({
    model: pair.model,
    reasoningEffort: pair.effort,
  })
  expect(world.store.piecesGivenBy(caller)).toHaveLength(2)
})

for (const provider of ['claude', 'codex'] as const) {
  it(`${provider}: the first give records its named service connection`, async () => {
    fixture(provider, 'endpoint-a')
    const caller = await world.aPersonOpens(host, 'caller')
    const given = accepted(
      await world.gives(host, caller, 'fern', {
        connectionId: 'endpoint-b',
        model: 'shared-model',
      }),
    )
    expect(world.store.connectionOf(given.owner)).toBe('endpoint-b')
  })

  for (const scenario of [
    {
      name: 'keeps its recorded pair when the next piece omits it',
      kind: 'valid',
      route: 'endpoint-a',
      expected: 'shared-model',
      effort: 'medium',
    },
    {
      name: 'keeps the next piece explicit pair',
      kind: 'asked',
      route: 'endpoint-a',
      expected: 'person-model',
      effort: 'medium',
    },
    {
      name: 'keeps the persons conversation pair',
      kind: 'person',
      route: 'endpoint-a',
      expected: 'person-model',
      effort: 'medium',
    },
    {
      name: 'keeps the built-in sign-in family',
      kind: 'recorded',
      route: 'sign-in',
      expected: 'shared-model',
      effort: 'medium',
    },
    {
      name: 'keeps the built-in key family',
      kind: 'recorded',
      route: 'api-key',
      expected: 'shared-model',
      effort: 'medium',
    },
  ] as const) {
    it(`${provider}: the next service piece ${scenario.name}`, async () => {
      const connectionId =
        scenario.route === 'endpoint-a' ? scenario.route : `${provider}:${scenario.route}`
      fixture(provider, connectionId)
      const caller = await world.aPersonOpens(host, 'caller')
      const one = accepted(
        await world.gives(host, caller, 'fern', {
          title: 'First',
          brief: 'First fictional piece',
          connectionId,
          model: 'shared-model',
          effort: 'medium',
        }),
      )
      const service = one.owner
      const turns = () =>
        world.sent.filter((turn) => turn.as === 'fern' && turn.words.includes('fictional piece'))
      await vi.waitFor(() => expect(turns()).toHaveLength(1))
      expect(world.store.connectionOf(service)).toBe(connectionId)
      if (scenario.kind === 'person') {
        host.claimSession(service, world.window)
        await host.setSessionSetting(
          service,
          { kind: 'model', model: 'person-model' },
          world.window,
        )
        expect(world.store.whatItRunsOn(service)?.aPersonChoseItAt).toEqual(expect.any(Number))
      }
      const two = accepted(
        await world.gives(host, caller, 'fern', {
          title: 'Second',
          brief: 'Second fictional piece',
          ...(scenario.kind === 'asked' ? { model: 'person-model', effort: 'medium' } : {}),
        }),
      )
      expect(two.owner).toBe(service)
      expect(
        world.store.piecesOwnedBy(service).find((piece) => piece.piece === two.piece)?.state,
      ).toBe('waiting')
      const reply = await host.replyToParent(
        {
          piece: one.label,
          outcome: 'done',
          summary: 'First finished.',
          resourcePaths: [],
          needsUserAction: false,
        },
        { ownerId: agentCallerId(service) },
      )
      expect(reply.ok).toBe(true)
      await vi.waitFor(() => expect(turns()).toHaveLength(2))
      expect(turns().map((turn) => ({ model: turn.model, effort: turn.effort }))).toEqual([
        { model: 'shared-model', effort: 'medium' },
        { model: scenario.expected, effort: scenario.effort },
      ])
      expect(world.store.connectionOf(service)).toBe(connectionId)
      expect(
        world.store.piecesOwnedBy(service).find((piece) => piece.piece === one.piece)?.state,
      ).toBe('answered')
    })
  }
}
