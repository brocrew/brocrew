import { defineComponent, h, provide, type Component } from 'vue'
import type { ClientApi } from '../../src/shared/client-api'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { desktopProviderApi } from '../../src/renderer/src/client-provider/window'

/**
 * `component` under a window client whose sessions and agents are `bridge`, a test's fake, as the
 * app provides its client. Make it once, outside any render function.
 */
export function throughTheClient(component: Component, bridge: unknown): Component {
  const client = Object.create(desktopProviderApi, {
    sessions: { get: () => bridge },
    agents: { get: () => bridge },
  }) as ClientApi
  return defineComponent({
    inheritAttrs: false,
    setup(_, { attrs }) {
      provide(CLIENT_PROVIDERS, client)
      return () => h(component, attrs)
    },
  })
}
