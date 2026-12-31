import { defineComponent, h, nextTick, provide, ref, type Component, type VNode } from 'vue'
import { afterEach, vi } from 'vitest'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import ProviderConnections from '../../src/renderer/src/components/ProviderConnections.vue'
import type { ClientApi } from '../../src/shared/client-api'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { providerConnectionFixtures } from '../../look/fixtures/providers'
import { settleTicks } from '../helpers/test-timing'
import { mount, unmountAll } from './harness'

export const settle = (): Promise<void> =>
  settleTicks(nextTick, { rounds: 5, timerMs: 0, tickFirst: true })

export function connectionsCardCleanUp(): void {
  afterEach(() => {
    unmountAll()
    vi.restoreAllMocks()
    Reflect.deleteProperty(window, 'api')
  })
}

export function fictionalAddedKey(provider: Provider): ProviderConnection {
  return {
    ...providerConnectionFixtures().find((row) => row.id === `${provider}:api-key`)!,
    id: `${provider}:fictional-added`,
    name: 'Fictional bakery',
  }
}

/** The provider's connections on their own, with no key saved unless a case says otherwise. */
export function mountConnections(
  provider: Provider,
  props: Record<string, unknown> = {},
  slots: Record<string, () => VNode> = {},
  client?: ClientApi,
) {
  const component: Component = ProviderConnections
  return mount(
    defineComponent(() => {
      if (client) provide(CLIENT_PROVIDERS, client)
      return () =>
        h(
          component,
          {
            provider,
            name: 'Fern',
            keyAuth: null,
            // The add sheet asks the built-in key what a check sends.
            apiKey: { checkSpends: ref(undefined), keySaid: ref(null) },
            signInAuth: { state: 'usable', login: 'account', expiresAt: null },
            keyStatus: { provider, set: false, setAt: null, inUse: false },
            loginMoved: 0,
            modelsKnown: false,
            ...props,
          },
          slots,
        )
    }),
    {},
  )
}

export function type(field: Element, value: string): void {
  const input = field as HTMLInputElement
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

/** Fills the open key sheet with a made-up key and saves it. */
export async function saveKeyNamed(name: string): Promise<void> {
  type(document.querySelector('[data-cy=connection-new-name]')!, name)
  type(document.querySelector('[data-cy=provider-key-input]')!, 'fictional-key-not-real')
  await settle()
  document.querySelector<HTMLButtonElement>('[data-cy=connection-key-save]')!.click()
  await settle()
}
