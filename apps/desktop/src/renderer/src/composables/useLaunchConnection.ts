import { computed, onMounted, watch } from 'vue'
import { SUPPORTED_PROVIDERS } from '@brobot2/shared/providers'
import type { NewConversationProps } from '../lib/new-conversation-props'
import { useModelLists } from './useModelLists'
import { useConnectionKinds } from './useConnectionKinds'

/** The connection the front door reads for its provider, where it stands, and the one it sends. */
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

  /**
   * 🔴 **UI-012 · R-1 — what the picker's face shows: the person's pick, else the last pick** (`09`
   * §8: *"last one picked"*), else what the host would start BroBot on — shown by name, like any
   * choice. ⚑ `null` while nothing names one; the face then says why in {@link shownEmpty}.
   */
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
  const launchReadiness = computed(() => {
    if (readConnectionId.value === undefined) return props.providerReadiness
    const check = lists.value.readiness(
      props.defaultProvider,
      props.team?.profileId,
      readConnectionId.value,
    )
    // A team door keeps its existing attempt once the connection has answered, ready or not; a
    // ready one speaks for itself, whatever the agent's default does.
    if (props.team && check.state === 'settled' && check.ready !== true)
      return props.providerReadiness
    return {
      ...props.providerReadiness,
      [props.defaultProvider]:
        props.programs?.[props.defaultProvider]?.standing === 'missing'
          ? false
          : check.state === 'settled'
            ? check.ready
            : null,
    }
  })
  /** Nothing is sent for a built-in connection: a start with nothing picked runs on it already. */
  const connectionToSend = computed(() => {
    const read = readConnectionId.value
    return (
      (modelMatchesProvider.value ? props.choices.connectionId : undefined) ??
      (read === undefined || kinds.isBuiltIn(props.defaultProvider, read) ? undefined : read)
    )
  })
  /** A held key pick the saved connections no longer offer: its key or the connection is gone. */
  const heldPickIsGone = computed(() => {
    const held = modelMatchesProvider.value ? props.choices.connectionId : undefined
    if (held === undefined || props.team) return false
    // Only one known not to be the subscription, which is never dropped here.
    if (kinds.signsIn(props.defaultProvider, held) !== false) return false
    const offered = lists.value.choices(props.defaultProvider)?.connections
    return offered !== undefined && !offered.some(({ id }) => id === held)
  })
  /**
   * Whether there is a connection to show a picker for: one the person chose, the one read when it
   * can run, or another of its provider's while it cannot.
   */
  const connectionPickable = computed(
    () =>
      props.choices.connectionId !== undefined ||
      SUPPORTED_PROVIDERS.some((provider) => {
        const connectionId = provider === props.defaultProvider ? readConnectionId.value : undefined
        const held = lists.value.held(provider, props.team?.profileId, connectionId)
        const rows = held?.state === 'answered' ? (held.connections ?? []) : []
        return (
          (Boolean(props.team) &&
            props.providerReadiness?.[provider] === null &&
            lists.value.readiness(provider, props.team?.profileId).state === 'pending') ||
          launchReadiness.value?.[provider] === true ||
          rows.some(
            (row) => row.id !== connectionId && (row.auth?.state ?? 'absent') !== 'absent',
          )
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
    launchReadiness,
    connectionToSend,
    connectionPickable,
  }
}
