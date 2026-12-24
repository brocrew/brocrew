import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import { OFFERED_PROVIDERS } from '@brobot2/shared/providers'
import {
  DEFAULT_PROFILE_ID,
  type Provider,
  type ProviderProgram,
} from '../../../shared/runtime-ipc'
import type { LaunchChoices } from '../lib/launch-choices'
import type { ModelLists } from '../lib/model-lists'
import { readableError } from '../lib/session-record'

/** The same provider decision for every New conversation surface. */
export function useLaunchProvider(
  modelLists: ModelLists,
  launchChoices: Ref<LaunchChoices>,
  programs: Readonly<Ref<Partial<Record<Provider, ProviderProgram>> | null>>,
  hooks: {
    signInUp?: () => boolean
    enabled?: () => boolean
    defaultProfileKnown?: () => boolean
  } = {},
) {
  const signInUp = hooks.signInUp ?? (() => false)
  const enabled = hooks.enabled ?? (() => true)
  const defaultProfileKnown = hooks.defaultProfileKnown ?? (() => true)
  const frontDoorProvider = ref<Provider | null>(null)
  /** The connection used last, which a new conversation starts on; known before it is read. */
  const lastUsedConnection = ref<string>()
  const frontDoorResolving = ref(true)
  const frontDoorChoiceError = ref<string | null>(null)
  const heldLaunchReadiness = computed(
    () =>
      Object.fromEntries(
        OFFERED_PROVIDERS.map((provider) => [
          provider,
          modelLists.choices(provider)?.ready ?? null,
        ]),
      ) as Record<Provider, boolean | null>,
  )

  const launchReadiness = ref<Record<Provider, boolean | null>>(
    Object.fromEntries(OFFERED_PROVIDERS.map((provider) => [provider, null])) as Record<
      Provider,
      boolean | null
    >,
  )

  /** The person's own pick that the provider now shown answered. */
  let shownFor = ''
  let frontDoorChoiceRead = 0
  let frontDoorChoicesAlive = true
  onBeforeUnmount(() => {
    frontDoorChoicesAlive = false
    frontDoorChoiceRead++
  })

  const selectedConnectionReady = computed(() => {
    const { provider, connectionId } = launchChoices.value
    return provider === null || connectionId === undefined
      ? null
      : (modelLists.choices(provider, undefined, connectionId)?.ready ?? null)
  })
  async function resolveFrontDoor(): Promise<void> {
    if (!enabled()) return
    const ours = ++frontDoorChoiceRead
    const { provider: askedProvider, connectionId } = launchChoices.value
    const pick = JSON.stringify([askedProvider, connectionId])
    // Deciding again on what is already shown leaves the page open to type in.
    frontDoorResolving.value = pick !== shownFor
    frontDoorChoiceError.value = null
    try {
      const answer = await modelLists.resolve({
        profileId: DEFAULT_PROFILE_ID,
        askedProvider,
        ...(connectionId === undefined ? {} : { askedConnectionId: connectionId }),
        providers: Object.entries(heldLaunchReadiness.value).map(([provider, ready]) => {
          const program = programs.value?.[provider as Provider]
          const connections = modelLists.choices(provider as Provider)?.connections ?? []
          return {
            provider: provider as Provider,
            ready:
              connectionId !== undefined && provider === askedProvider
                ? selectedConnectionReady.value
                : ready,
            program: program === undefined ? null : { standing: program.standing },
            setUp: connections.length > 0,
            keySavedAt: Math.max(0, ...connections.map((one) => one.keySavedAt ?? 0)),
          }
        }),
      })
      if (frontDoorChoicesAlive && ours === frontDoorChoiceRead) {
        launchReadiness.value = Object.fromEntries(
          answer.readiness.map(({ provider, ready }) => [provider, ready]),
        ) as Record<Provider, boolean | null>
        // A sign-in on screen is about the provider shown, whose signed-out answer must not move
        // the door off it: only the person's own pick does.
        if (!signInUp() || pick !== shownFor) frontDoorProvider.value = answer.provider
        if (connectionId === undefined) lastUsedConnection.value = answer.connectionId
        shownFor = pick
      }
    } catch (error) {
      if (frontDoorChoicesAlive && ours === frontDoorChoiceRead)
        frontDoorChoiceError.value = readableError(error)
    } finally {
      if (frontDoorChoicesAlive && ours === frontDoorChoiceRead) frontDoorResolving.value = false
    }
  }
  watch(
    [
      () => launchChoices.value.provider,
      () => launchChoices.value.connectionId,
      selectedConnectionReady,
      heldLaunchReadiness,
      programs,
      enabled,
    ],
    () => void resolveFrontDoor(),
    { immediate: true, flush: 'sync' },
  )
  watch(signInUp, (up) => {
    if (!up) void resolveFrontDoor()
  })

  watch(
    [enabled, defaultProfileKnown],
    ([ready, known]) => {
      if (ready && known)
        for (const provider of OFFERED_PROVIDERS)
          void modelLists.read(provider, DEFAULT_PROFILE_ID, { once: true })
    },
    { immediate: true },
  )
  return {
    provider: frontDoorProvider,
    lastUsedConnection,
    readiness: launchReadiness,
    resolving: frontDoorResolving,
    error: frontDoorChoiceError,
    retry: resolveFrontDoor,
  }
}
