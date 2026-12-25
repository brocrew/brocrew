import { expect, it } from 'vitest'
import ProviderSetupProgress from '../../src/renderer/src/components/ProviderSetupProgress.vue'
import { IDLE_CLAUDE_SETUP } from './claude-setup-state.fixture'
import { mount } from './harness'

it('says a failed sign-in in one line, its raw failure behind Details', async () => {
  const error = 'Sign-in failed at /fictional/provider/login: test diagnostic'
  const m = mount(ProviderSetupProgress, {
    state: {
      ...IDLE_CLAUDE_SETUP,
      progress: 'Waiting for sign-in…',
    },
    error,
    check: 'Check',
  })
  expect(m.q('native-sign-in-error').textContent?.trim()).toBe('Sign-in failed. Try again.')
  expect(m.host.innerText).not.toContain('/fictional/')
  m.q('error-details-toggle').click()
  await expect.poll(() => m.host.innerText).toContain(error)
})
