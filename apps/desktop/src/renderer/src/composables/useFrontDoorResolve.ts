import { computed, onBeforeUnmount, useTemplateRef, watch, ref } from 'vue'
import type { Provider, ProviderProgram, ProviderVersion } from '../../../shared/runtime-ipc'
import { DEFAULT_PROFILE_ID, PROVIDER_NAME } from '../../../shared/runtime-ipc'
import type { ClientScreenApi } from '../../../shared/client-screen-api'
import type { AgentStore } from '../lib/agent-store'
import type { WhatAPickBecame } from '../../../shared/model-choice-contracts'
import { pickInAConversation, type PickedModel } from '../lib/model-lists'
import type { Surface } from './useSurface'
import type { SessionStore } from '../lib/session-store'
import { NO_LAUNCH_CHOICES, type LaunchChoices } from '../lib/launch-choices'
import { readableError, profileItRunsAs } from '../lib/session-record'
import { useClientProviders } from '../client-provider/injection'
import { oneReadAtATime } from '../lib/one-read-at-a-time'
import { useModelLists } from './useModelLists'
import { useProfileSignIn } from './useProfileSignIn'

export function profilesToProbe(input: {
  /** Known profile ids, or null before they are read. */
  known: readonly string[] | null
  /** The profile the front door runs as. */
  launchChoice: string
  /** The open conversation's profile, or null. */
  openProfile: string | null
}): string[] {
  const known = input.known ?? []
  const wanted = [input.launchChoice, input.openProfile ?? '']
  return [...new Set(wanted.filter((id) => id !== '' && known.includes(id)))]
}

/** Holds launch choices and the provider readings shared by launchers and the open conversation. */
export function useFrontDoorResolve({
  runtime,
  screen,
  store,
  agentStore,
  areActionableReadsClosed,
}: {
  runtime: () => ClientScreenApi
  screen: Surface
  store: SessionStore
  agentStore: AgentStore
  areActionableReadsClosed: () => boolean
}) {
  const { place, active, activeId } = screen
  const frontDoorProvider = ref<Provider | null>(null)
  const frontDoorResolving = ref(true)
  const frontDoorChoiceError = ref<string | null>(null)

  /**
   * Re-read on each move between places, so a program installed from the form's link shows
   * on coming back. A failed read stays silent here; the Providers screen reports it.
   */
  const programs = ref<Partial<Record<Provider, ProviderProgram>> | null>(null)
  let programsRead = 0
  async function readProgramsOnce(): Promise<void> {
    const reading = ++programsRead
    try {
      const versions = await runtime().providerVersions()
      const found: Partial<Record<Provider, ProviderProgram>> = {}
      for (const [provider, version] of Object.entries(versions) as [Provider, ProviderVersion][]) {
        if (version.program !== undefined) found[provider] = version.program
      }
      if (reading === programsRead) programs.value = found
    } catch {
      // said on the Providers screen
    }
  }
  const readPrograms = oneReadAtATime(readProgramsOnce)
  watch(place, () => void readPrograms())

  /** Kept apart from capabilities because reading a model list can start a provider probe. */
  const providerClient = useClientProviders()
  const modelLists = useModelLists(providerClient)

  const heldLaunchReadiness = computed(
    () =>
      Object.fromEntries(
        (Object.keys(PROVIDER_NAME) as Provider[]).map((provider) => [
          provider,
          modelLists.choices(provider)?.ready ?? null,
        ]),
      ) as Record<Provider, boolean | null>,
  )

  const launchReadiness = ref<Record<Provider, boolean | null>>(
    Object.fromEntries(
      (Object.keys(PROVIDER_NAME) as Provider[]).map((provider) => [provider, null]),
    ) as Record<Provider, boolean | null>,
  )

  /** Keyed per provider and profile, so a burst of credential changes coalesces. */
  const authRefreshes = new Map<string, () => Promise<void>>()
  function authChangedFor(profileId: string, changedProvider?: Provider): void {
    for (const provider of changedProvider
      ? [changedProvider]
      : (Object.keys(PROVIDER_NAME) as Provider[])) {
      modelLists.forget(profileId, { retainAnswered: true, provider })
      const key = `${provider}:${profileId}`
      let refresh = authRefreshes.get(key)
      if (!refresh) {
        refresh = oneReadAtATime(async () => {
          if (areActionableReadsClosed()) return
          await Promise.all([
            readPrograms(),
            useProfileSignIn(provider, profileId, providerClient).check(),
            modelLists.reread(provider),
            ...listsShown.value
              .filter((shown) => shown.provider === provider)
              .map((shown) => modelLists.read(shown.provider, shown.profileId)),
          ])
        })
        authRefreshes.set(key, refresh)
      }
      void refresh()
    }
  }

  /**
   * Profile ids with a provider home, plus the default; null until read.
   * Limits which profiles get a model-list probe.
   */
  const profiles = ref<string[] | null>(null)

  async function refreshProfiles(): Promise<void> {
    try {
      profiles.value = await runtime().profiles()
    } catch {
      // A failed re-read keeps the last list; the startup read reports failures.
    }
  }

  /**
   * The launcher's choices, held here because NewConversation is unmounted when a conversation
   * opens over it. In memory only; unlike the words, they are not saved across a restart.
   */
  const launchChoices = ref<LaunchChoices>({ ...NO_LAUNCH_CHOICES })
  const shownProfiles = computed<string[]>(() =>
    profilesToProbe({
      known: profiles.value,
      launchChoice: DEFAULT_PROFILE_ID,
      // A conversation that ran as nobody has no profile to probe.
      openProfile: profileItRunsAs(active.value?.meta ?? null),
    }),
  )

  /**
   * The default profile's lists for every provider (the new-conversation form offers them
   * all), and the open conversation's list for its own provider only.
   */
  const listsShown = computed(() => {
    const open = active.value?.meta ?? null
    return shownProfiles.value.flatMap((profileId) =>
      profileId === DEFAULT_PROFILE_ID
        ? (Object.keys(PROVIDER_NAME) as Provider[]).map((provider) => ({ provider, profileId }))
        : open === null
          ? []
          : [{ provider: open.provider, profileId }],
    )
  })

  /** The form under `ref="frontDoor"`, which says whether a sign-in is up on it. */
  const form = useTemplateRef<{ readonly signInUp: boolean }>('frontDoor')
  const signInUp = (): boolean => form.value?.signInUp === true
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
        // A sign-in on screen is about the provider shown, whose signed-out answer must not move
        // the door off it: only the person's own pick does.
        const pick = JSON.stringify([askedProvider, connectionId])
        if (!signInUp() || pick !== shownFor) frontDoorProvider.value = answer.provider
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
      () => agentStore.identities.value,
    ],
    () => void resolveFrontDoor(),
    { immediate: true, flush: 'sync' },
  )
  watch(signInUp, (up) => {
    if (!up) void resolveFrontDoor()
  })
  watch(
    listsShown,
    (shown) => {
      for (const { provider, profileId } of shown) {
        void modelLists.read(provider, profileId, { once: true })
      }
    },
    { immediate: true },
  )

  function pickModelForActive(pick: PickedModel): Promise<WhatAPickBecame | null | undefined> {
    const id = activeId.value
    return id === null ? Promise.resolve(undefined) : pickInAConversation(store, id, pick)
  }

  return {
    pickModelForActive,
    resolveFrontDoor,
    frontDoorProvider,
    frontDoorResolving,
    frontDoorChoiceError,
    programs,
    modelLists,
    profiles,
    refreshProfiles,
    readPrograms,
    launchChoices,
    launchReadiness,
    authChangedFor,
    invalidatePrograms: () => {
      programsRead++
    },
  }
}
