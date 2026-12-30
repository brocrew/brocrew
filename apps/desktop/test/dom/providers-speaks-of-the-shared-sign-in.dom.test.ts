import { afterEach, expect, it } from 'vitest'
import { nextTick } from 'vue'
import type { AuthState, RuntimeBridge } from '../../src/shared/runtime-ipc'
import ProvidersScreen from '../../src/renderer/src/components/ProvidersScreen.vue'
import { providersBridge } from '../../look/fixtures/providers'
import { CAPABILITY_FIXTURE } from '../provider-capability-fixture'
import { settleTicks } from '../helpers/test-timing'
import { mount, unmountAll } from './harness'

afterEach(unmountAll)

it.each<[AuthState, string, string[]]>([
  [
    { state: 'unknown', reason: 'A fictional reason.', timedOut: true },
    "Couldn't check the sign-in.",
    ['The check timed out.'],
  ],
  [{ state: 'unknown', reason: 'A fictional reason.' }, "Couldn't check the sign-in.", []],
  [
    { state: 'absent', reason: 'A fictional reason.', why: 'expired' },
    'Sign in to use Codex',
    ['Sign-in expired.'],
  ],
  [
    { state: 'stale', reason: 'A fictional reason.' },
    'Sign in again to use Codex',
    ['Sign-in no longer works.'],
  ],
])('Providers speaks of the sign-in all agents share: %o', async (codex, heading, reasons) => {
  providersBridge()
  const { runtime } = window.api
  const other = runtime.checkProviderAuth
  const checkProviderAuth: RuntimeBridge['checkProviderAuth'] = async (asked) =>
    asked.provider === 'codex' ? codex : other(asked)
  window.api = { ...window.api, runtime: { ...runtime, checkProviderAuth } }
  const m = mount(
    ProvidersScreen,
    {
      capabilities: CAPABILITY_FIXTURE,
      warnings: { walls: [], unread: false },
      clock: Date.UTC(2026, 9, 30),
    },
    { width: 1180, height: 900 },
  )
  await settleTicks(nextTick, { rounds: 5, timerMs: 0, tickFirst: true })
  expect(m.q('sign-in-heading').textContent).toBe(heading)
  expect(m.all('sign-in-reason').map(({ textContent }) => textContent)).toEqual(reasons)
  expect(m.q('sign-in-panel').textContent).not.toContain('this agent')
})
