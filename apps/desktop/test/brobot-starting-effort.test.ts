import { afterEach, beforeEach, expect, it } from 'vitest'
import { type ModelChoice } from '@brobot2/runtime'
import { FakeProviderSessions } from '@brobot2/runtime/testing'
import { DEFAULT_PROFILE_ID } from '../src/shared/runtime-ipc'
import { CapturingRuntime, F093World } from './lib/f093-host'
import { aPersonLaunched } from './lib/a-person-launched'

let world: F093World
beforeEach(() => {
  world = new F093World()
})
afterEach(async () => world.dispose())

function aHostOffering(...efforts: string[]) {
  class Runtime extends CapturingRuntime {
    override async listModels(): Promise<ModelChoice[]> {
      return [
        {
          id: 'harbour',
          label: 'Harbour',
          isDefault: true,
          defaultEffort: 'low',
          efforts: efforts.map((id) => ({ id, label: id })),
        },
      ]
    }
  }
  const sessions = new FakeProviderSessions()
  return world.buildHost(false, {
    createRuntime: (provider) => new Runtime(provider, sessions, world.end),
  })
}

it('shows the provider default and starts BroBot on the pair the person sends', async () => {
  const host = aHostOffering('low', 'medium', 'high')
  const { provider } = host.resolveProviderLaunch({
    askedProvider: null,
    providers: [
      { provider: 'claude', ready: true },
      { provider: 'codex', ready: true },
    ],
  })
  expect(provider).toBe('codex')
  const choices = await host.providerLaunchChoices(provider)
  expect(choices).toMatchObject({
    defaultModel: { model: 'harbour', effort: 'low' },
    defaultModelToSend: null,
    list: { models: [expect.objectContaining({ id: 'harbour', defaultEffort: 'low' })] },
  })

  const { sessionId } = await host.createSession(
    {
      provider,
      profileId: DEFAULT_PROFILE_ID,
      connectionId: choices.defaultConnectionId,
      model: 'harbour',
      reasoningEffort: 'low',
    },
    world.window,
  )
  expect(world.end.newest()).toMatchObject({
    provider: 'codex',
    options: { model: 'harbour', reasoningEffort: 'low' },
  })
  expect(world.store.whatItRunsOn(sessionId)).toMatchObject({
    model: 'harbour',
    reasoningEffort: 'low',
  })
})

it('uses an explicit effort and offers the saved pick for the next named launch', async () => {
  const host = aHostOffering('low', 'medium', 'high')
  await host.createSession(
    { provider: 'codex', connectionId: 'codex:sign-in', model: 'harbour', reasoningEffort: 'low' },
    world.window,
  )
  expect(world.end.newest().options.reasoningEffort).toBe('low')

  await aPersonLaunched(host, 'codex', DEFAULT_PROFILE_ID, { model: 'harbour', effort: 'high' })
  const choices = await host.providerLaunchChoices('codex')
  expect(choices.defaultModel).toEqual({
    model: 'harbour',
    effort: 'high',
  })
  await host.createSession(
    {
      provider: 'codex',
      profileId: DEFAULT_PROFILE_ID,
      connectionId: 'codex:sign-in',
      model: 'harbour',
      reasoningEffort: 'high',
    },
    world.window,
  )
  expect(world.end.newest().options.reasoningEffort).toBe('high')
})

it('keeps the provider effort for other profiles or a model without medium', async () => {
  let host = aHostOffering('low', 'medium')
  await host.createSession(
    { provider: 'codex', profileId: 'reader', connectionId: 'codex:sign-in', model: 'harbour' },
    world.window,
  )
  expect(world.end.newest().options.reasoningEffort).toBe('low')

  host = aHostOffering('low', 'high')
  await host.createSession(
    { provider: 'codex', connectionId: 'codex:sign-in', model: 'harbour' },
    world.window,
  )
  expect(world.end.newest().options.reasoningEffort).toBe('low')
})
