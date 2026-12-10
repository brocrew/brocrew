import { expect, it, vi } from 'vitest'
import { defineComponent, h, ref, type Component } from 'vue'
import ProviderConnections from '../../src/renderer/src/components/ProviderConnections.vue'
import type { ConnectionKindView } from '../../src/shared/connection-views'
import { endpointKindFixture } from '../../look/fixtures/connection-reads'
import { providersBridge } from '../../look/fixtures/providers'
import { connectionsCardCleanUp, settle } from './connections-card.fixture'
import { mount } from './harness'

connectionsCardCleanUp()

it('opens the key sheet once its kind is read, with all that kind asks for', async () => {
  providersBridge()
  let answer: (kinds: ConnectionKindView[]) => void = () => {}
  const kinds = new Promise<ConnectionKindView[]>((done) => (answer = done))
  Object.assign(window.api.runtime, {
    connectionKinds: vi.fn(() => kinds),
    connectionViews: async () => [],
    onProvidersChanged: () => () => {},
  })
  const list = ref<{ addKey(): void } | null>(null)
  const component: Component = ProviderConnections
  mount(
    defineComponent(
      () => () =>
        h(component, {
          ref: list,
          provider: 'codex',
          name: 'Fern',
          apiKey: { checkSpends: ref(undefined), keySaid: ref(null) },
          signInAuth: { state: 'absent', reason: 'No login.' },
          keyStatus: { provider: 'codex', set: false, setAt: null, inUse: false },
          loginMoved: 0,
        }),
    ),
    {},
  )
  await settle()
  const sheet = () => document.querySelector('[data-cy=connection-key-sheet]')

  list.value!.addKey()
  await settle()
  expect(sheet()).toBeNull()

  answer([endpointKindFixture('codex')])
  await settle()
  const labels = [...sheet()!.querySelectorAll('label')].map((label) => label.textContent?.trim())
  expect(labels).toEqual(['Name', 'Address', 'API key'])
})
