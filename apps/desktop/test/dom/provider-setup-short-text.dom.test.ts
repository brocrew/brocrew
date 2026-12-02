import { expect, it } from 'vitest'
import ProviderSetupProgress from '../../src/renderer/src/components/ProviderSetupProgress.vue'
import { mount } from './harness'

it('keeps the sign-in action visible and its raw failure behind Details', async () => {
  const error = 'Sign-in failed at /fictional/provider/login: test diagnostic'
  const m = mount(ProviderSetupProgress, {
    progress: 'Waiting for sign-in…',
    authUrl: 'https://example.invalid/sign-in',
    error,
  })
  expect(m.q('native-sign-in-error').textContent?.trim()).toBe('Sign-in failed. Try again.')
  expect(m.host.innerText).not.toContain('/fictional/')
  expect(m.q('native-sign-in-link').getAttribute('href')).toBe('https://example.invalid/sign-in')
  m.q('error-details-toggle').click()
  await expect.poll(() => m.host.innerText).toContain(error)
})
