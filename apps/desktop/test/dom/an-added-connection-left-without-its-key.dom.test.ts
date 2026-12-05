import { expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { Provider } from '@brobot2/shared'
import { providersBridge, providerConnectionFixtures } from '../../look/fixtures/providers'
import {
  connectionsCardCleanUp,
  fictionalAddedKey,
  mountConnections,
  saveKeyNamed,
  settle,
  type,
} from './connections-card.fixture'

connectionsCardCleanUp()

/** An older build that saves a key keeps only the built-in ones: the added row stays, keyless. */
it.each(['claude', 'codex'] as const)(
  '%s: an added connection without its key says so, can be re-keyed or removed, and keeps its name',
  async (provider: Provider) => {
    providersBridge()
    const added = fictionalAddedKey(provider)
    const addConnection = vi.fn()
    Object.assign(window.api.runtime, {
      providerConnections: async () => [...providerConnectionFixtures(), added],
      apiKeyStatus: async () => ({ provider, set: false, setAt: null, inUse: false }),
      addProviderConnection: addConnection,
      onProvidersChanged: () => () => {},
    })
    const m = mountConnections(provider)
    await settle()

    const pane = m
      .all('provider-connection')
      .find((one) => one.getAttribute('data-connection') === added.id)
    expect(pane, 'the keyless added row is listed').toBeDefined()
    expect(pane!.querySelector('[data-cy=connection-status]')?.textContent?.trim()).toBe(
      'API key needs attention',
    )
    for (const action of ['provider-key-replace', 'provider-key-remove']) {
      const button = pane!.querySelector<HTMLButtonElement>(`[data-cy=${action}]`)
      expect(button, action).not.toBeNull()
      expect(button!.disabled, action).toBe(false)
    }

    m.q('connection-add').click()
    await settle()
    m.q('connection-add-api-key').click()
    await settle()
    await saveKeyNamed('fictional BAKERY')
    expect(document.querySelector('[data-cy=connection-key-said]')?.textContent).toContain(
      'A connection with this name already exists.',
    )
    expect(addConnection).not.toHaveBeenCalled()
  },
)

/** A record holds its name before it is set up, so the list on screen does not show it. */
it.each(['claude', 'codex'] as const)(
  '%s: a key named after a subscription that is not set up is refused and nothing is saved',
  async (provider: Provider) => {
    providersBridge()
    const subscription = providerConnectionFixtures().find(
      (row) => row.id === `${provider}:sign-in`,
    )!
    const addConnection = vi.fn()
    const saveKey = vi.fn()
    Object.assign(window.api.runtime, {
      apiKeyStatus: async () => ({ provider, set: false, setAt: null, inUse: false }),
      checkProviderAuth: async () => ({ state: 'absent', why: 'no-login' }),
      addProviderConnection: addConnection,
      onProvidersChanged: () => () => {},
    })
    const m = mountConnections(provider, {
      apiKey: { checkSpends: ref(undefined), keySaid: ref(null), saveAndCheck: saveKey },
      signInAuth: { state: 'absent', why: 'no-login' },
    })
    await settle()
    expect(
      m.all('provider-connection').map((one) => one.getAttribute('data-connection')),
      'the subscription is not set up',
    ).not.toContain(subscription.id)

    // With nothing set up the kinds are offered as tiles, with no add menu to open first.
    m.q('connection-add-api-key').click()
    await settle()
    await saveKeyNamed(subscription.name.toUpperCase())
    expect(document.querySelector('[data-cy=connection-key-said]')?.textContent).toContain(
      'A connection with this name already exists.',
    )
    expect(saveKey).not.toHaveBeenCalled()
    expect(addConnection).not.toHaveBeenCalled()
  },
)

it('a rename to a taken name says only that the name is taken', async () => {
  providersBridge()
  Object.assign(window.api.runtime, {
    updateProviderConnection: async () => {
      throw new Error(
        "Error invoking remote method 'runtime:command': Error: A connection with this name already exists.",
      )
    },
    onProvidersChanged: () => () => {},
  })
  const m = mountConnections('claude')
  await settle()
  m.q('connection-edit').click()
  await settle()
  type(document.querySelector('[data-cy=connection-name]')!, 'API key')
  await settle()
  document.querySelector<HTMLButtonElement>('[data-cy=connection-save]')!.click()
  await settle()
  expect(document.body.textContent).toContain('A connection with this name already exists.')
  expect(document.body.textContent).not.toContain('Error invoking remote method')
})
