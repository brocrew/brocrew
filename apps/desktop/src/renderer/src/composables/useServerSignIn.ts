import { computed, ref, shallowRef, watch } from 'vue'
import type { ClientProviderApi } from '../../../shared/client-provider-api'
import { createProviderAccess, type ProviderAccess } from '../lib/provider-access'
import type { SessionRecord } from '../lib/session-record'
import { signInFact } from './useProfileSignIn'
import { useProviderConnections } from './useProviderConnections'

/**
 * The sign-in on the server a conversation runs on, asked once the server refused something for it.
 * It is the reading Providers shows, so both say the same and offer the same command.
 */
export function useServerSignIn(
  record: () => SessionRecord,
  /** The refusal the conversation shows for its last turn. */
  refused: () => string | null,
  client: ClientProviderApi,
  enabled: boolean,
) {
  const connections = useProviderConnections(() => enabled)
  const server = computed(() => {
    const id = record().meta?.connectionId
    const row = connections.value.find((one) => one.id === id)
    if (row?.sshHost == null) return null
    return { id: row.id, provider: row.provider, name: row.name, host: row.sshHost }
  })
  /** The error of a message refused for want of a sign-in; no other error is about the server's. */
  const refusedMessage = computed(() =>
    record().errorRefusedAs === 'sign-in' ? record().error : null,
  )
  const access = shallowRef<ProviderAccess | null>(null)
  watch(
    () => server.value?.id,
    () => {
      const of = server.value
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
  /** Decided by what the server answers, never by the words of the refusal. */
  const signedOut = computed(() => {
    const said = access.value?.auth.value
    return (
      (refusedMessage.value !== null || refused() !== null) &&
      said?.state === 'absent' &&
      said.server === 'not-signed-in' &&
      // While it is asked again there is nothing to say yet.
      access.value?.authBusy.value === 'idle'
    )
  })
  /** The error the server's own words replace, also once it is signed in again. */
  const replaced = ref<string | null>(null)
  watch(
    [signedOut, refusedMessage],
    ([out, message]) => {
      if (message === null) replaced.value = null
      else if (out) replaced.value = message
    },
    { immediate: true },
  )
  return { server, access, signedOut, replaced }
}
