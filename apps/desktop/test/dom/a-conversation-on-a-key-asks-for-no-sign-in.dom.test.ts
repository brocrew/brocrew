import { afterEach, beforeEach, expect, it } from 'vitest'
import { nextTick, reactive } from 'vue'
import { compatibilityConnectionId, type Provider } from '@brobot2/shared'
import { allProviderCapabilities } from '../../../../packages/runtime/src/capabilities'
import type { AuthState } from '../../src/shared/runtime-ipc'
import { DEFAULT_PROFILE_ID } from '../../src/shared/runtime-ipc'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import SessionPanel from '../../src/renderer/src/components/SessionPanel.vue'
import {
  forgetProfileSignIns,
  useProfileSignIn,
} from '../../src/renderer/src/composables/useProfileSignIn'
import { createTranscript } from '../../src/renderer/src/lib/transcript'
import { providersBridge } from '../../look/fixtures/providers'
import { settleTicks } from '../helpers/test-timing'
import { META, mount, paneProps, record, unmountAll } from './harness'

const absent: AuthState = { state: 'absent', reason: 'No fictional login.', why: 'no-login' }
const settle = (): Promise<void> =>
  settleTicks(nextTick, { rounds: 5, timerMs: 0, tickFirst: true })

beforeEach(() => {
  providersBridge()
})
afterEach(() => {
  unmountAll()
  forgetProfileSignIns()
  Reflect.deleteProperty(window, 'api')
})

/** A conversation on one connection, after something found no sign-in on this computer. */
function conversation(provider: Provider, method: 'sign-in' | 'api-key' | 'added-key') {
  const connectionId =
    method === 'added-key'
      ? `${provider}:fictional-added`
      : compatibilityConnectionId(provider, method)
  const meta = { ...META, provider, profileId: DEFAULT_PROFILE_ID, connectionId }
  // What Providers reads of the subscription is the window's one fact for this profile.
  useProfileSignIn(provider, DEFAULT_PROFILE_ID).auth = absent
  return meta
}

for (const provider of ['claude', 'codex'] as const) {
  it.each([
    ['api-key', 0],
    ['added-key', 0],
    ['sign-in', 1],
  ] as const)(
    `${provider}: above the message box, a conversation on its %s shows %i sign-in panels`,
    async (method, panels) => {
      const r = record([])
      r.meta = conversation(provider, method)
      const m = mount(
        ConversationPane,
        reactive(paneProps({ record: r, capabilities: allProviderCapabilities() })),
      )
      await settle()
      expect(m.all('sign-in-panel')).toHaveLength(panels)
    },
  )

  it.each([
    ['api-key', 0],
    ['added-key', 0],
    ['sign-in', 1],
  ] as const)(
    `${provider}: in the Agent tab, a conversation on its %s shows %i sign-in panels`,
    async (method, panels) => {
      const m = mount(SessionPanel, {
        state: createTranscript(),
        session: conversation(provider, method),
        profile: DEFAULT_PROFILE_ID,
        capabilities: allProviderCapabilities(),
      })
      await settle()
      expect(m.all('sign-in-panel')).toHaveLength(panels)
    },
  )
}
