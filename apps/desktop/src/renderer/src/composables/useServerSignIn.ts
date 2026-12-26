import { computed, ref, shallowRef, watch } from 'vue'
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
    if (row?.sshHost == null) return null
    return { id: row.id, provider: row.provider, name: row.name, host: row.sshHost }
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
  /** The error of a message its sign-in or connection refused; a check says nothing of any other. */
  const refusedMessage = computed(() => {
    const { error, errorRefusedAs: as } = record()
    return as === 'sign-in' || as === 'connection' ? error : null
  })
  const access = shallowRef<ProviderAccess | null>(null)
  // One watch opens it and asks, so nothing known from before is shown as if it had just been said.
  // A provider goes on trying after it has said a refusal, and the server holds the sign-in refused
  // only once the turn has ended: it is asked again then.
  watch(
    () =>
      [
        answers.value?.id,
        refusedMessage.value ?? refused(),
        record().sessionId,
        record().control.status === 'working',
      ] as const,
    ([id, refusal], before) => {
      const of = answers.value
      if (id !== before?.[0])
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
      if (refusal !== null) void access.value?.check()
    },
    { immediate: true },
  )
  const notReady = computed(() => {
    const said = access.value?.auth.value
    return said?.state === 'unknown' || (said?.state === 'absent' && said.server !== undefined)
  })
  /**
   * Whether the server's own words stand for the refusal: it isn't ready, or gave no answer.
   * Decided by what its check says, never by the words of the refusal. Before the first answer
   * there is nothing to say; asked again, what stands stays, with the button that was pressed.
   */
  const saysWhy = ref(false)
  watch(
    () =>
      [
        record().sessionId,
        refusedMessage.value ?? refused(),
        access.value?.authBusy.value === 'checking',
        server.value !== null && notReady.value,
      ] as const,
    ([sessionId, refusal, checking, says], before) => {
      if (!checking || sessionId !== before?.[0] || refusal !== before[1])
        saysWhy.value = !checking && says && refusal !== null
    },
    { immediate: true },
  )
  return { server, access, unread, saysWhy, refusedMessage }
}
