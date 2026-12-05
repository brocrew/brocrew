import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref, type Component } from 'vue'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import ProviderConnections from '../../src/renderer/src/components/ProviderConnections.vue'
import { providersBridge, providerConnectionFixtures } from '../../look/fixtures/providers'
import { settleTicks } from '../helpers/test-timing'
import { mount, unmountAll } from './harness'

const settle = (): Promise<void> =>
  settleTicks(nextTick, { rounds: 5, timerMs: 0, tickFirst: true })
afterEach(() => {
  unmountAll()
  vi.restoreAllMocks()
  Reflect.deleteProperty(window, 'api')
})
function type(field: Element, value: string) {
  const input = field as HTMLInputElement
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

/** While the card is busy a re-read updates the rows shown and appends none. */
it.each(['claude', 'codex'] as const)(
  '%s: an added key is checked even while the list does not show its row yet',
  async (provider: Provider) => {
    providersBridge()
    const added: ProviderConnection = {
      ...providerConnectionFixtures().find((row) => row.id === `${provider}:api-key`)!,
      id: `${provider}:fictional-added`,
      name: 'Fictional bakery',
    }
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
    const component: Component = ProviderConnections
    const m = mount(
      defineComponent(
        () => () =>
          h(component, {
            provider,
            name: 'Fern',
            keyAuth: null,
            apiKey: { checkSpends: ref(undefined), keySaid: ref(null), keyStatus: ref(null) },
            signInAuth: { state: 'usable', login: 'account', expiresAt: null },
            keyStatus: { provider, set: true, setAt: 1, inUse: true },
            loginMoved: 0,
            modelsKnown: false,
            keepControls: true,
          }),
      ),
      {},
    )
    await settle()

    m.q('connection-add').click()
    await settle()
    m.q('connection-add-api-key').click()
    await settle()
    type(document.querySelector('[data-cy=connection-new-name]')!, added.name)
    type(document.querySelector('[data-cy=provider-key-input]')!, 'fictional-key-not-real')
    await settle()
    document.querySelector<HTMLButtonElement>('[data-cy=connection-key-save]')!.click()
    await settle()

    expect(check).toHaveBeenCalledWith({ provider, connectionId: added.id })
  },
)
