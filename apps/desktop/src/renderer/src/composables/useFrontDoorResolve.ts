import { computed, onBeforeUnmount, watch, type Ref } from 'vue'
import type { Provider, ProviderProgram } from '../../../shared/runtime-ipc'
import { DEFAULT_PROFILE_ID } from '../../../shared/runtime-ipc'
import type { AgentStore } from '../lib/agent-store'
import type { LaunchChoices } from '../lib/launch-choices'
import type { ModelLists } from '../lib/model-lists'
import { readableError } from '../lib/session-record'

/** Keeps the front door's resolved provider and readiness current; returns the way to ask again. */
export function useFrontDoorResolve(screen: {
  readonly launchChoices: Readonly<Ref<LaunchChoices>>
  readonly modelLists: ModelLists
  readonly heldLaunchReadiness: Readonly<Ref<Record<Provider, boolean | null>>>
  readonly programs: Readonly<Ref<Partial<Record<Provider, ProviderProgram>> | null>>
  readonly agentStore: AgentStore
  readonly launchReadiness: Ref<Record<Provider, boolean | null>>
  readonly frontDoorProvider: Ref<Provider | null>
  readonly frontDoorResolving: Ref<boolean>
  readonly frontDoorChoiceError: Ref<string | null>
}): () => Promise<void> {
  const {
    launchChoices,
    modelLists,
    heldLaunchReadiness,
    programs,
    agentStore,
    launchReadiness,
    frontDoorProvider,
    frontDoorResolving,
    frontDoorChoiceError,
  } = screen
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
    const ours = ++frontDoorChoiceRead
    frontDoorResolving.value = true
    frontDoorChoiceError.value = null
    try {
      const { provider: askedProvider, connectionId } = launchChoices.value
      const answer = await modelLists.resolve({
        profileId: DEFAULT_PROFILE_ID,
        askedProvider,
        ...(connectionId === undefined ? {} : { askedConnectionId: connectionId }),
        providers: Object.entries(heldLaunchReadiness.value).map(([provider, ready]) => {
          const program = programs.value?.[provider as Provider]
          return {
            provider: provider as Provider,
            ready:
              connectionId !== undefined && provider === askedProvider
                ? selectedConnectionReady.value
                : ready,
            program: program === undefined ? null : { standing: program.standing },
          }
        }),
      })
      if (frontDoorChoicesAlive && ours === frontDoorChoiceRead) {
        launchReadiness.value = Object.fromEntries(
          answer.readiness.map(({ provider, ready }) => [provider, ready]),
        ) as Record<Provider, boolean | null>
        frontDoorProvider.value = answer.provider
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
      () => agentStore.identities.value,
    ],
    () => void resolveFrontDoor(),
    { immediate: true, flush: 'sync' },
  )
  return resolveFrontDoor
}
