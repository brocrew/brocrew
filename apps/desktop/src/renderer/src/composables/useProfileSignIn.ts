import { reactive } from 'vue'
import { SUPPORTED_PROVIDERS } from '@brobot2/shared'
import type { AuthState, Provider } from '../../../shared/runtime-ipc'
import type { ClientProviderApi } from '../../../shared/client-provider-api'
import { useClientProviders } from '../client-provider/injection'
import {
  createSignInGesture,
  observe,
  ownSignInFacts,
  ticketFor,
  type SignInFact,
  type SignInFacts,
  type SignInPair,
  type SignInPhase,
} from '../lib/sign-in-gesture'
import { useConnectionKinds } from './useConnectionKinds'

/**
 * One profile's sign-in for one provider, and the gestures that renew it: check, sign in inside the
 * profile, copy the machine sign-in, cancel. The state is shared per provider and profile, so a
 * conversation and its agent card ask once and always agree.
 */
export interface ProfileSignIn {
  readonly provider: Provider
  /** The latest answer, or `null` before the first one. */
  auth: AuthState | null
  readonly busy: SignInPhase
  /** What the last gesture said, in the words of whoever produced it. Never a credential. */
  readonly notice: string | null
  readonly noticeSummary?: string | null
  check(probe?: boolean): Promise<void>
  signIn(): Promise<void>
  copyMachineSignIn(): Promise<void>
  cancel(): Promise<void>
}

interface ProfileSignIns {
  readonly facts: SignInFacts
  readonly held: Map<string, ProfileSignIn>
}
let clients = new WeakMap<ClientProviderApi, ProfileSignIns>()

function signInsFor(api: ClientProviderApi): ProfileSignIns {
  let shared = clients.get(api)
  if (shared === undefined) {
    const kinds = useConnectionKinds(api)
    // Read now: which pair is the subscription's is asked as soon as a sign-in is.
    for (const provider of SUPPORTED_PROVIDERS) kinds.of(provider)
    const facts = ownSignInFacts((provider) => kinds.builtIn(provider, 'sign-in'))
    shared = { facts, held: new Map() }
    clients.set(api, shared)
  }
  return shared
}

const keyOf = (pair: SignInPair): string => `${pair.provider}:${pair.profileId}`

/**
 * What one provider×profile's sign-in is known to be, for every surface in the window: the agent
 * cards, the Providers page and the title bar read it, and each check writes what it learns into it.
 */
export function signInFact(
  pair: SignInPair,
  api: ClientProviderApi = useClientProviders(),
): SignInFact {
  return signInsFor(api).facts(pair)
}

export function useProfileSignIn(
  provider: Provider,
  profileId: string,
  api: ClientProviderApi = useClientProviders(),
): ProfileSignIn {
  const shared = signInsFor(api)
  const { held } = shared
  const pair = { provider, profileId }
  const known = held.get(keyOf(pair))
  if (known) return known
  const fact = shared.facts(pair)
  const gesture = createSignInGesture({
    pair: () => pair,
    bridge: () => api,
    fact: shared.facts,
    keepsFailedChecks: true,
    words: {
      signedIn: () => 'Signed in.',
      unchanged: 'Already up to date. Nothing changed.',
    },
    checkWhileBusy: 'after',
    // Whatever a sign-in or a copy did, the profile is asked again.
    settled: (phase) => {
      if (phase !== 'checking') void gesture.check()
    },
  })
  const one: ProfileSignIn = reactive({
    provider,
    get auth() {
      return fact.auth
    },
    set auth(next: AuthState | null) {
      observe(fact, ticketFor(fact), next)
    },
    get busy() {
      return gesture.busy
    },
    get notice() {
      return gesture.notice
    },
    get noticeSummary() {
      return gesture.noticeSummary
    },
    check: (probe = false) => gesture.check(undefined, probe),
    signIn: () => gesture.signIn(),
    copyMachineSignIn: () => gesture.copyMachineSignIn(),
    cancel: () => gesture.cancel(),
  })
  held.set(keyOf(pair), one)
  return one
}

/**
 * The sign-in a conversation depends on: none for one that runs on a saved API key, whatever is
 * known of the profile's sign-in. A provider's one subscription is built in, so any other recorded
 * connection takes a key.
 */
export function useSignInOfConversation(
  conversation: { readonly provider: Provider; readonly connectionId?: string },
  profileId: string,
  api: ClientProviderApi,
): ProfileSignIn | null {
  const { provider, connectionId } = conversation
  return connectionId === undefined || useConnectionKinds(api).signsIn(provider, connectionId)
    ? useProfileSignIn(provider, profileId, api)
    : null
}

/** Forget every held sign-in and what is known of it: for tests, where each mount is its own run. */
export function forgetProfileSignIns(): void {
  clients = new WeakMap()
}
