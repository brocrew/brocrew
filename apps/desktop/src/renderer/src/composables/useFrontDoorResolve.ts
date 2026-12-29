import { useLaunchProvider } from './useLaunchProvider'
import { computed, useTemplateRef, watch, ref } from 'vue'
import { OFFERED_PROVIDERS } from '@brobot2/shared/providers'
import type { Provider, ProviderProgram, ProviderVersion } from '../../../shared/runtime-ipc'
import { DEFAULT_PROFILE_ID, PROVIDER_NAME } from '../../../shared/runtime-ipc'
import type { ClientScreenApi } from '../../../shared/client-screen-api'
import type { AgentStore } from '../lib/agent-store'
import type { WhatAPickBecame } from '../../../shared/model-choice-contracts'
import { pickInAConversation, type PickedModel } from '../lib/model-lists'
import type { Surface } from './useSurface'
import type { SessionStore } from '../lib/session-store'
import { NO_LAUNCH_CHOICES, type LaunchChoices } from '../lib/launch-choices'
import { profileItRunsAs } from '../lib/session-record'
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

  /** Keyed per provider and profile, so a burst of credential changes coalesces. */
  const authRefreshes = new Map<string, () => Promise<void>>()
  function authChangedFor(
    profileId: string,
    changedProvider?: Provider,
    changed: 'sign-ins' | 'connections' = 'connections',
  ): void {
    for (const provider of changedProvider
      ? [changedProvider]
      : (Object.keys(PROVIDER_NAME) as Provider[])) {
      modelLists.forget(profileId, { retainAnswered: true, provider, changed })
      const key = `${provider}:${profileId}`
      let refresh = authRefreshes.get(key)
      if (!refresh) {
        refresh = oneReadAtATime(async () => {
          if (areActionableReadsClosed()) return
          const round = Promise.all([
            readPrograms(),
            useProfileSignIn(provider, profileId, providerClient).check(),
            modelLists.reread(provider, { leavingServers: true }),
          ])
          // Not waited for: one on a server can take long to say that it is away.
          for (const shown of listsShown.value)
            if (shown.provider === provider) void modelLists.read(shown.provider, shown.profileId)
          await round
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
        ? OFFERED_PROVIDERS.map((provider) => ({ provider, profileId }))
        : open === null
          ? []
          : [{ provider: open.provider, profileId }],
    )
  })

  /** The form under `ref="frontDoor"`, which says whether a sign-in is up on it. */
  const form = useTemplateRef<{ readonly signInUp: boolean }>('frontDoor')
  const signInUp = (): boolean => form.value?.signInUp === true
  const {
    provider: frontDoorProvider,
    lastUsedConnection,
    readiness: launchReadiness,
    resolving: frontDoorResolving,
    error: frontDoorChoiceError,
    retry: resolveFrontDoor,
  } = useLaunchProvider(modelLists, launchChoices, programs, {
    signInUp,
    defaultProfileKnown: () => profiles.value?.includes(DEFAULT_PROFILE_ID) === true,
  })
  watch(
    () => agentStore.identities.value,
    () => void resolveFrontDoor(),
  )
  watch(
    listsShown,
    (shown) => {
      for (const { provider, profileId } of shown) {
        if (profileId !== DEFAULT_PROFILE_ID)
          void modelLists.read(provider, profileId, { once: true })
      }
    },
    { immediate: true },
  )

  function pickModelForActive(pick: PickedModel): Promise<WhatAPickBecame | null | undefined> {
    const id = activeId.value
    return id === null
      ? Promise.resolve(undefined)
      : pickInAConversation(store, id, pick, 'record', modelLists)
  }

  return {
    pickModelForActive,
    resolveFrontDoor,
    frontDoorProvider,
    lastUsedConnection,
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
