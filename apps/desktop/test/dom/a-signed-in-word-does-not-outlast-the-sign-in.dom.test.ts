import { afterEach, describe, expect, it } from 'vitest'
import SignInPanel from '../../src/renderer/src/components/SignInPanel.vue'
import {
  forgetProfileSignIns,
  signInFact,
  useProfileSignIn,
} from '../../src/renderer/src/composables/useProfileSignIn'
import { useClientProviders } from '../../src/renderer/src/client-provider/injection'
import { providersBridge } from '../../look/fixtures/providers'
import { DEFAULT_PROFILE_ID, type AuthState } from '../../src/shared/runtime-ipc'
import { CAPABILITY_FIXTURE } from '../provider-capability-fixture'
import { mount, unmountAll } from './harness'

const USABLE: AuthState = { state: 'usable', login: 'account', expiresAt: null }

/** The box as it stands once another surface has learned something newer than this sign-in. */
async function boxAfterSigningIn(learnedElsewhere: AuthState) {
  providersBridge()
  window.api.runtime.signInProvider = async () => ({ success: true, state: USABLE })
  window.api.runtime.checkProviderAuth = async () => USABLE
  const api = useClientProviders()
  const own = useProfileSignIn('codex', DEFAULT_PROFILE_ID, api)
  await own.signIn()
  await expect.poll(() => own.busy).toBe('idle')
  expect(own.noticeSummary).toBe('Signed in.')

  signInFact({ provider: 'codex', profileId: DEFAULT_PROFILE_ID }, api).auth = learnedElsewhere
  return mount(SignInPanel, {
    displayName: 'Codex',
    state: own.auth,
    signIn: CAPABILITY_FIXTURE.codex.signIn,
    reprovision: CAPABILITY_FIXTURE.codex.reprovisionAuth,
    busy: own.busy,
    notice: own.notice,
    noticeSummary: own.noticeSummary,
  })
}

afterEach(() => {
  unmountAll()
  forgetProfileSignIns()
})

describe('what an earlier sign-in said', () => {
  it.each<[string, AuthState]>([
    ['no longer works', { state: 'stale', reason: 'The test sign-in was refused.' }],
    ['is gone', { state: 'absent', reason: 'This profile has never been signed in.' }],
  ])(
    'is not shown once another surface finds that the sign-in %s',
    async (_said, learnedElsewhere) => {
      const box = await boxAfterSigningIn(learnedElsewhere)
      expect(box.host.querySelector('[data-cy="sign-in-start"]')).not.toBeNull()
      expect(box.host.querySelector('[data-cy="sign-in-notice"]')).toBeNull()
      expect(box.host.textContent).not.toContain('Signed in.')
    },
  )
})
