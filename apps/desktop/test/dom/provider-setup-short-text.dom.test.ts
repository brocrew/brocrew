import { expect, it } from 'vitest'
import ProviderSetupProgress from '../../src/renderer/src/components/ProviderSetupProgress.vue'
import { mount } from './harness'

it('says a failed sign-in in one line, its raw failure behind Details', async () => {
  const error = 'Sign-in failed at /fictional/provider/login: test diagnostic'
  const m = mount(ProviderSetupProgress, {
    progress: 'Waiting for sign-in…',
    error,
  })
  expect(m.q('native-sign-in-error').textContent?.trim()).toBe('Sign-in failed. Try again.')
  expect(m.host.innerText).not.toContain('/fictional/')
  m.q('error-details-toggle').click()
  await expect.poll(() => m.host.innerText).toContain(error)
})
