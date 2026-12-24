import { expect, it, vi } from 'vitest'
import type { ProviderLaunchChoices } from '../src/shared/provider-launch'
import { createModelLists } from './lib/model-lists-fixture'

const NOT_INSTALLED = {
  state: 'absent',
  reason: 'Claude is not installed here.',
} as const

/** This computer has no Claude of its own: its list never has models, whatever servers it offers. */
const answer = (servers: ProviderLaunchChoices['connections']): ProviderLaunchChoices => ({
  list: {
    provider: 'claude',
    notAsked: { ok: false, reason: 'refused', detail: NOT_INSTALLED.reason },
    standIn: null,
    models: [],
    lastPicked: null,
    startsOn: null,
  },
  auth: NOT_INSTALLED,
  ready: false,
  defaultModel: null,
  defaultModelToSend: null,
  defaultConnectionId: 'claude:sign-in',
  connections: servers,
})

function listsOf(read: () => Promise<ProviderLaunchChoices>) {
  const providerLaunchChoices = vi.fn(read)
  const unused = async (): Promise<never> => {
    throw new Error('not used')
  }
  const lists = createModelLists(() => ({
    providerLaunchChoices,
    resolveProviderLaunch: unused,
    addHandAddedModel: unused,
    deleteHandAddedModel: unused,
  }))
  return { lists, providerLaunchChoices }
}

it('offers a server once it answers, though this computer has no models of its own', async () => {
  let answered = false
  const { lists } = listsOf(async () =>
    answer(
      answered
        ? [
            {
              id: 'garden',
              provider: 'claude',
              name: 'Garden box',
              authMethod: 'sign-in',
              credentialSource: 'provider-sign-in',
              sshHost: 'garden',
              enabled: true,
              kind: 'claude-server',
              auth: { state: 'usable', login: 'account', expiresAt: null },
            },
          ]
        : [],
    ),
  )
  await lists.read('claude')
  expect(lists.choices('claude')?.connections).toEqual([])
  answered = true
  await lists.reread('claude')
  expect(lists.choices('claude')?.connections?.map(({ name }) => name)).toEqual(['Garden box'])
})

it('asks a computer without models nothing again when only the agents moved', async () => {
  const { lists, providerLaunchChoices } = listsOf(async () => answer([]))
  await lists.read('claude')
  await lists.reread()
  expect(providerLaunchChoices).toHaveBeenCalledTimes(1)
})
