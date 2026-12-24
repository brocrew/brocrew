import { computed, shallowRef, watch } from 'vue'
import type { ClientProviderApi } from '../../../shared/client-provider-api'
import { createProviderAccess, type ProviderAccess } from '../lib/provider-access'
import type { SessionRecord } from '../lib/session-record'
import { signInFact } from './useProfileSignIn'
import { useConnectionKinds } from './useConnectionKinds'
import { useProviderConnections } from './useProviderConnections'

/**
 * The sign-in on the server a conversation runs on, asked once the server refused something for it.
 * It is the reading Providers shows, so both say the same and offer the same command. A saved key is
 * asked about the same way, to know whether it still can't be used.
 */
export function useServerSignIn(
  record: () => SessionRecord,
  /** The refusal the conversation shows for its last turn. */
  refused: () => string | null,
  client: ClientProviderApi,
  enabled: boolean,
) {
  const connections = useProviderConnections(() => enabled)
  const kinds = useConnectionKinds(client)
  const connection = computed(() => {
    const id = record().meta?.connectionId
    return connections.value.find((one) => one.id === id) ?? null
  })
  const server = computed(() => {
    const row = connection.value
    return row?.sshHost == null ? null : { id: row.id, provider: row.provider, host: row.sshHost }
  })
  /** The connection that answers for itself; this computer's sign-in is asked for the profile. */
  const answers = computed(() => {
    const row = connection.value
    return server.value !== null || (row && kinds.signsIn(row.provider, row.id) === false)
      ? row
      : null
  })
  /** Whether the connections, and so which one answers, are not known yet. */
  const unread = computed(() => connections.value.length === 0)
  /** The error of a message refused for want of a sign-in; no other error is about the server's. */
  const refusedMessage = computed(() =>
    record().errorRefusedAs === 'sign-in' ? record().error : null,
  )
  const access = shallowRef<ProviderAccess | null>(null)
  watch(
    () => answers.value?.id,
    () => {
      const of = answers.value
      access.value =
        of === null
          ? null
          : createProviderAccess(
              () => of.provider,
              () => {},
              () => client,
              (pair) => signInFact(pair, client),
              () => of.id,
            )
    },
    { immediate: true },
  )
  watch(
    [access, refusedMessage, refused],
    ([own, message, refusal]) => {
      if (own !== null && (message !== null || refusal !== null)) void own.check()
    },
    { immediate: true },
  )
  /**
   * Whether the server's own words stand for the refusal: it isn't ready, or gave no answer.
   * Decided by what its check says, never by the words of the refusal.
   */
  const saysWhy = computed(() => {
    const said = access.value?.auth.value
    return (
      server.value !== null &&
      (refusedMessage.value !== null || refused() !== null) &&
      (said?.state === 'unknown' || (said?.state === 'absent' && said.server !== undefined)) &&
      // While it is asked again there is nothing to say yet.
      access.value?.authBusy.value === 'idle'
    )
  })
  return { server, access, unread, saysWhy, refusedMessage }
}
