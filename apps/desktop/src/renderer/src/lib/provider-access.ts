import { ref, shallowRef } from 'vue'
import type { ApiKeyStatus, AuthState, Provider } from '../../../shared/runtime-ipc'
import type { ClientProviderApi } from '../../../shared/client-provider-api'
import { DEFAULT_PROFILE_ID } from '../../../shared/runtime-ipc'
import { readableError } from './session-record'

export type AuthPhase = 'idle' | 'checking' | 'copying' | 'signing-in'

/** One set of login/key readings for a provider row and its controls. Gestures stay serialized. */
export function createProviderAccess(
  provider: () => Provider,
  changed: () => void,
  bridge: () => Pick<ClientProviderApi, 'checkProviderAuth' | 'apiKeyStatus'>,
) {
  const auth = shallowRef<AuthState | null>(null)
  const authBusy = ref<AuthPhase>('idle')
  const keyStatus = shallowRef<ApiKeyStatus | null>(null)
  const keyError = ref<string | null>(null)
  /** Why the newest check got no answer, while a working sign-in is still shown; else `null`. */
  const unanswered = ref<string | null>(null)
  let checkAgain = false
  let probeAgain = false

  const asked = () => ({ provider: provider(), profileId: DEFAULT_PROFILE_ID })

  async function withGesture(
    phase: Exclude<AuthPhase, 'idle'>,
    run: () => Promise<void>,
  ): Promise<void> {
    if (authBusy.value !== 'idle') return
    authBusy.value = phase
    try {
      await run()
    } finally {
      authBusy.value = 'idle'
      if (phase !== 'checking') changed()
      if (checkAgain) {
        const probe = probeAgain
        checkAgain = false
        probeAgain = false
        void check(probe)
      }
    }
  }

  async function check(probe = false): Promise<void> {
    if (authBusy.value !== 'idle') {
      checkAgain = true
      probeAgain ||= probe
      return
    }
    await withGesture('checking', async () => {
      let said: AuthState
      try {
        said = await bridge().checkProviderAuth(
          probe ? { ...asked(), probe: true as const } : asked(),
        )
      } catch (error) {
        said = { state: 'unknown', reason: readableError(error) }
      }
      // A check that ran out of time learned nothing, so a working sign-in stays as it was.
      const kept = said.state === 'unknown' && said.timedOut && auth.value?.state === 'usable'
      unanswered.value = kept && said.state === 'unknown' ? said.reason : null
      if (!kept) auth.value = said
    })
  }

  async function readKey(): Promise<void> {
    try {
      keyStatus.value = await bridge().apiKeyStatus({ provider: provider() })
      keyError.value = null
    } catch (error) {
      keyError.value = readableError(error)
    }
  }

  return { auth, authBusy, keyStatus, keyError, unanswered, asked, withGesture, check, readKey }
}

export type ProviderAccess = ReturnType<typeof createProviderAccess>
