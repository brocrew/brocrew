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
} from './connections-card.fixture'

connectionsCardCleanUp()

/** While the card is busy a re-read updates the rows shown and appends none. */
it.each(['claude', 'codex'] as const)(
  '%s: an added key is checked even while the list does not show its row yet',
  async (provider: Provider) => {
    providersBridge()
    const added = fictionalAddedKey(provider)
    let saved = false
    const check = vi.fn(async () => ({ ok: true as const }))
    Object.assign(window.api.runtime, {
      providerConnections: async () =>
        saved ? [...providerConnectionFixtures(), added] : providerConnectionFixtures(),
      addProviderConnection: async () => {
        saved = true
        return { connection: added }
      },
      checkApiKey: check,
      onProvidersChanged: () => () => {},
    })
    const m = mountConnections(provider, {
      apiKey: { checkSpends: ref(undefined), keySaid: ref(null), keyStatus: ref(null) },
      keyStatus: { provider, set: true, setAt: 1, inUse: true },
      keepControls: true,
    })
    await settle()

    m.q('connection-add').click()
    await settle()
    m.q('connection-add-api-key').click()
    await settle()
    await saveKeyNamed(added.name)

    expect(check).toHaveBeenCalledWith({ provider, connectionId: added.id })
  },
)
