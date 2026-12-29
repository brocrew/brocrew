import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, provide, type Component } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { desktopClient } from '../lib/desktop-client'
import { inertRuntime, withInert } from '../lib/inert-window-api'
import { META, mount, paneProps, record, unmountAll } from './harness'

afterEach(unmountAll)

/** A conversation in the shop folder, on a connection to this computer or to a server. */
async function shown(sshHost: string | undefined, tab: 'open' | 'info') {
  const providerConnections = vi.fn(async () => [
    { id: 'box', provider: 'claude', name: 'Shop box', enabled: true, sshHost },
  ])
  const runtime = withInert(
    {
      providerCatalogue: async () => PROVIDER_DESCRIPTORS,
      providerConnections,
      onProvidersChanged: () => () => {},
    } as never,
    inertRuntime,
  )
  const client = desktopClient(
    () => runtime as never,
    undefined,
    undefined,
    () => runtime as never,
  )
  const r = record([])
  r.meta = { ...META, cwd: '/srv/shop', connectionId: 'box' }
  const pane = paneProps({
    record: r,
    drawerOpen: true,
    drawerTab: tab,
    onRevealPath: async () => ({ ok: true, path: '/srv/shop' }),
  })
  const Host = defineComponent({
    setup() {
      provide(CLIENT_PROVIDERS, client)
      return () => h(ConversationPane as Component, pane)
    },
  })
  const view = mount(Host, {}, { width: 1400, height: 900 })
  await vi.waitFor(() => expect(providerConnections).toHaveBeenCalled())
  return view
}

it('offers reveal only on this computer and keeps the path and copy on both', async () => {
  for (const server of [undefined, 'shop-box']) {
    const view = await shown(server, 'info')
    await vi.waitFor(() => {
      view.q('session-cwd')
      view.q('info-copy-cwd')
      expect(view.all('info-reveal-cwd')).toHaveLength(server ? 0 : 1)
    })
    view.unmount()
  }
})
