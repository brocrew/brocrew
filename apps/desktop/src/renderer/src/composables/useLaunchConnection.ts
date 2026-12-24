import { computed, onMounted, watch } from 'vue'
import { OFFERED_PROVIDERS } from '@brobot2/shared/providers'
import { onAServer as runsOnServer } from '@brobot2/shared'
import type { NewConversationProps } from '../lib/new-conversation-props'
import { useModelLists } from './useModelLists'
import { useConnectionKinds } from './useConnectionKinds'
import { useProviderConnections } from './useProviderConnections'

/** The connection the front door reads for its provider, and where it stands. It is also the one sent. */
export function useLaunchConnection(
  props: Readonly<NewConversationProps> & {
    readonly providerReadiness: NonNullable<NewConversationProps['providerReadiness']> | null
  },
  /** Drops the connection the form holds, with the model picked on it. */
  forgetThePick: () => void,
) {
  /** ⚑ **The window's model lists** — see {@link props.lists}. */
  const lists = computed(() => props.lists ?? useModelLists())
  const kinds = useConnectionKinds()
  const recorded = useProviderConnections()

  const modelMatchesProvider = computed(
    () => props.choices.provider === null || props.choices.provider === props.defaultProvider,
  )

  const readConnectionId = computed(
    () =>
      (modelMatchesProvider.value ? props.choices.connectionId : undefined) ??
      lists.value.choices(props.defaultProvider, props.team?.profileId)?.defaultConnectionId,
  )
  const launchChoices = computed(() =>
    lists.value.choices(props.defaultProvider, props.team?.profileId, readConnectionId.value),
  )
  /** Whether the connection read runs on a server, where this computer's program plays no part. */
  const onAServer = computed(() =>
    runsOnServer(launchChoices.value?.connections?.find(({ id }) => id === readConnectionId.value)),
  )
  const launchReadiness = computed(() => {
    if (readConnectionId.value === undefined) return props.providerReadiness
    const check = lists.value.readiness(
      props.defaultProvider,
      props.team?.profileId,
      readConnectionId.value,
    )
    // A team door keeps its existing attempt once the connection has answered, ready or not; a
    // ready one speaks for itself.
    if (props.team && check.state === 'settled' && check.ready !== true)
      return props.providerReadiness
    return {
      ...props.providerReadiness,
      [props.defaultProvider]:
        !onAServer.value && props.programs?.[props.defaultProvider]?.standing === 'missing'
          ? false
          : check.state === 'settled'
            ? check.ready
            : null,
    }
  })
  /** A held key pick the saved connections no longer offer: its key or the connection is gone. */
  const heldPickIsGone = computed(() => {
    const held = modelMatchesProvider.value ? props.choices.connectionId : undefined
    if (held === undefined || props.team) return false
    // Only one known not to be the subscription, which is never dropped here.
    if (kinds.signsIn(props.defaultProvider, held) !== false) return false
    // One a person added goes with its record: the list below can be older than it.
    if (!kinds.isBuiltIn(props.defaultProvider, held))
      return recorded.value.length > 0 && !recorded.value.some(({ id }) => id === held)
    const offered = lists.value.choices(props.defaultProvider)?.connections
    return offered !== undefined && !offered.some(({ id }) => id === held)
  })
  const asking = (connectionId?: string): boolean =>
    lists.value.readiness(props.defaultProvider, props.team?.profileId, connectionId).state ===
    'pending'
  /** The server used last until its own models are read: the page doesn't wait for it alone. */
  const awaitedServer = computed(() => {
    const server = recorded.value.find(
      (row) =>
        row.id === props.lastUsedConnection &&
        row.provider === props.defaultProvider &&
        runsOnServer(row),
    )
    if (server === undefined) return undefined
    return asking() || (readConnectionId.value === server.id && asking(server.id))
      ? server
      : undefined
  })
  /** What can be chosen meanwhile, as recorded here; each is checked once it's chosen. */
  const recordedMeanwhile = computed(() =>
    awaitedServer.value === undefined
      ? []
      : recorded.value.filter(
          (row) =>
            row.enabled &&
            row.provider === props.defaultProvider &&
            (!kinds.isBuiltIn(row.provider, row.id) || kinds.signsIn(row.provider, row.id)),
        ),
  )
  /**
   * Whether there is a connection to show a picker for: one the person chose, the one read when it
   * can run, or another of its provider's while it cannot.
   */
  const connectionPickable = computed(
    () =>
      props.choices.connectionId !== undefined ||
      recordedMeanwhile.value.some((row) => row.id !== awaitedServer.value?.id) ||
      OFFERED_PROVIDERS.some((provider) => {
        const connectionId = provider === props.defaultProvider ? readConnectionId.value : undefined
        const held = lists.value.held(provider, props.team?.profileId, connectionId)
        const rows = held?.state === 'answered' ? (held.connections ?? []) : []
        return (
          (Boolean(props.team) &&
            props.providerReadiness?.[provider] === null &&
            lists.value.readiness(provider, props.team?.profileId).state === 'pending') ||
          launchReadiness.value?.[provider] === true ||
          rows.some((row) => row.id !== connectionId && (row.auth?.state ?? 'absent') !== 'absent')
        )
      }),
  )
  onMounted(() => {
    watch(heldPickIsGone, (gone) => gone && forgetThePick(), { immediate: true })
    watch(
      [() => props.defaultProvider, () => props.team?.profileId, readConnectionId, lists],
      () => {
        if (readConnectionId.value !== undefined)
          void lists.value.read(props.defaultProvider, props.team?.profileId, {
            once: true,
            connectionId: readConnectionId.value,
          })
      },
      { immediate: true },
    )
  })
  return {
    lists,
    modelMatchesProvider,
    readConnectionId,
    launchChoices,
    onAServer,
    launchReadiness,
    connectionPickable,
    awaitedServer,
    recordedMeanwhile,
  }
}
