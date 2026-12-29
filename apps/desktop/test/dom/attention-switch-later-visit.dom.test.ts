import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, provide } from 'vue'
import { providersBridge } from '../../look/fixtures/providers'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import SettingsScreen from '../../src/renderer/src/components/SettingsScreen.vue'
import { createAgentStore } from '../../src/renderer/src/lib/agent-store'
import type { RuntimeBridge } from '../../src/shared/runtime-ipc'
import { desktopClient } from '../lib/desktop-client'
import { mount, unmountAll } from './harness'

afterEach(() => {
  unmountAll()
  Reflect.deleteProperty(window, 'api')
})

it('saves "Show when something needs you" on a later visit to Settings too', async () => {
  providersBridge()
  let saved = false
  window.api = {
    ...window.api,
    attentionPreference: { read: async () => saved, write: async (on) => (saved = on) },
  }
  const nothing = () => undefined
  const client = desktopClient(
    () => window.api.runtime,
    nothing,
    nothing,
    nothing,
    nothing,
    nothing,
    nothing,
    nothing,
    nothing,
    nothing,
    nothing,
    nothing,
    () => window.api,
  )
  const store = createAgentStore({
    agentIdentities: async () => ({
      identities: [],
      foldersWithoutARow: [],
      use: [],
      defaultApprovalMode: 'ask',
      externalMcpServers: [],
    }),
  } as unknown as RuntimeBridge)
  await store.load()
  const settings = defineComponent({
    setup() {
      provide(CLIENT_PROVIDERS, client)
      const props = { tab: 'general' as const, capabilities: null, warnings: null, clock: 0, store }
      return () => h(SettingsScreen, props)
    },
  })
  const visit = () => {
    const page = mount(settings, {})
    return { page, toggle: page.q('attention-signals-switch') as HTMLInputElement }
  }

  const first = visit()
  await vi.waitFor(() => expect(first.toggle.checked).toBe(false))
  first.toggle.click()
  await vi.waitFor(() => expect(saved).toBe(true))
  first.page.unmount()

  const later = visit()
  expect(later.toggle.checked).toBe(true)
  later.toggle.click()
  expect(later.toggle.checked).toBe(false)
  await vi.waitFor(() => expect(saved).toBe(false))
})
