import { computed, ref, shallowRef } from 'vue'
import { connectionKindsOf } from './connection-kinds'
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
  bridge: () => Pick<
    ClientProviderApi,
    'checkProviderAuth' | 'apiKeyStatus' | 'connectionKinds' | 'connectionViews'
  >,
  signInOf: SignInFacts,
  /** Names the one connection; without it these are of the one a start with nothing picked uses. */
  connectionId?: () => string | undefined,
) {
  /** The window's one answer about this sign-in, which the title bar reads too. */
  const auth = computed<AuthState | null>({
    get: () => signInOf(asked()).auth,
    set: (next) => {
      const fact = signInOf(asked())
      observe(fact, ticketFor(fact), next)
    },
  })
  /** The last working read of this sign-in, which stays while a later check could not be had. */
  const lastUsable = computed(() => signInOf(asked()).lastUsable ?? null)
  const authBusy = ref<AuthPhase>('idle')
  const keyStatus = shallowRef<ApiKeyStatus | null>(null)
  const keyError = ref<string | null>(null)
  /** Why the newest check got no answer, while a working sign-in is still shown; else `null`. */
  const unanswered = ref<string | null>(null)
  let checkAgain = false
  let probeAgain = false

  /** The one connection these readings are of, when they are of one. */
  const own = () => {
    const id = connectionId?.()
    return id === undefined ? {} : { connectionId: id }
  }

  const kinds = () => connectionKindsOf(bridge())
  const marked = shallowRef<{ provider: Provider; id: string | undefined } | null>(null)
  /** The host marks no connection while none is set up: the sign-in is then the one to ask about. */
  function defaultId(): string | undefined {
    const mark = marked.value?.provider === provider() ? marked.value.id : undefined
    return mark ?? kinds().builtIn(provider(), 'sign-in')
  }
  /** Which connection a start with nothing picked uses now; a failed read keeps what was read. */
  async function readDefault(): Promise<void> {
    const of = provider()
    try {
      await kinds().read(of)
      const rows = await bridge().connectionViews(of)
      marked.value = { provider: of, id: rows.find((row) => row.isDefault)?.id }
    } catch {
      // The check then names what is held, and the host judges it.
    }
  }

  const asked = () => {
    const id = connectionId === undefined ? defaultId() : connectionId()
    return {
      provider: provider(),
      profileId: DEFAULT_PROFILE_ID,
      ...(id === undefined ? {} : { connectionId: id }),
    }
  }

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
      let unread: unknown
      try {
        await kinds().read(provider())
      } catch (error) {
        unread = error
      }
      if (connectionId === undefined) await readDefault()
      const pair = asked()
      const fact = signInOf(pair)
      const ticket = ticketFor(fact)
      let said: AuthState
      try {
        // A named reading that can't say which connection it is would answer for another.
        if (connectionId !== undefined && pair.connectionId === undefined) throw unread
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

  return {
    auth,
    lastUsable,
    authBusy,
    keyStatus,
    keyError,
    unanswered,
    asked,
    withGesture,
    check,
    readKey,
    readDefault,
  }
}

export type ProviderAccess = ReturnType<typeof createProviderAccess>
