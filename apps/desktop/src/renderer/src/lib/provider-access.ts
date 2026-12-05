import { computed, ref, shallowRef } from 'vue'
import { compatibilityConnectionId } from '@brobot2/shared'
import type { ApiKeyStatus, AuthState, Provider } from '../../../shared/runtime-ipc'
import type { ClientProviderApi } from '../../../shared/client-provider-api'
import { DEFAULT_PROFILE_ID } from '../../../shared/runtime-ipc'
import { checkRanOutOfTime } from './credential-words'
import { readableError } from './session-record'
import { observe, ticketFor, type SignInFacts } from './sign-in-gesture'

export type AuthPhase = 'idle' | 'checking' | 'copying' | 'signing-in'

/** One set of login/key readings for a provider row and its controls. Gestures stay serialized. */
export function createProviderAccess(
  provider: () => Provider,
  changed: () => void,
  bridge: () => Pick<ClientProviderApi, 'checkProviderAuth' | 'apiKeyStatus'>,
  signInOf: SignInFacts,
  connectionId?: () => string,
) {
  /** The window's one answer about this sign-in, which the title bar reads too. */
  const auth = computed<AuthState | null>({
    get: () => signInOf(asked()).auth,
    set: (next) => {
      const fact = signInOf(asked())
      observe(fact, ticketFor(fact), next)
    },
  })
  const authBusy = ref<AuthPhase>('idle')
  const keyStatus = shallowRef<ApiKeyStatus | null>(null)
  const keyError = ref<string | null>(null)
  /** Why the newest check got no answer, while a working sign-in is still shown; else `null`. */
  const unanswered = ref<string | null>(null)
  let checkAgain = false
  let probeAgain = false

  /** The one connection these readings are of, when they are of one. */
  const own = () => (connectionId === undefined ? {} : { connectionId: connectionId() })

  const asked = () => ({
    provider: provider(),
    profileId: DEFAULT_PROFILE_ID,
    connectionId:
      connectionId?.() ??
      compatibilityConnectionId(provider(), keyStatus.value?.set ? 'api-key' : 'sign-in'),
  })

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
      if (connectionId === undefined && keyStatus.value === null) await readKey()
      const pair = asked()
      const fact = signInOf(pair)
      const ticket = ticketFor(fact)
      let said: AuthState
      try {
        said = await bridge().checkProviderAuth(probe ? { ...pair, probe: true as const } : pair)
      } catch (error) {
        said = { state: 'unknown', reason: readableError(error) }
      }
      observe(fact, ticket, said)
      // Said beside the working sign-in that a check which ran out of time left in place.
      unanswered.value =
        checkRanOutOfTime(said) && said.state === 'unknown' && fact.auth?.state === 'usable'
          ? said.reason
          : null
    })
  }

  async function readKey(): Promise<void> {
    try {
      keyStatus.value = await bridge().apiKeyStatus({ provider: provider(), ...own() })
      keyError.value = null
    } catch (error) {
      keyError.value = readableError(error)
    }
  }

  return { auth, authBusy, keyStatus, keyError, unanswered, asked, withGesture, check, readKey }
}

export type ProviderAccess = ReturnType<typeof createProviderAccess>
