import type { ClientProviderApi } from '../../../shared/client-provider-api'
import { DEFAULT_PROFILE_ID } from '../../../shared/runtime-ipc'
import type { ModelLists } from '../lib/model-lists'

export function followLaunchChanges(
  client: Pick<ClientProviderApi, 'onProvidersChanged'>,
  lists: ModelLists,
): () => void {
  return client.onProvidersChanged((message) => {
    if (message.what === 'usage') return
    if (message.what === 'models') return void lists.reread(message.provider)
    lists.forget(DEFAULT_PROFILE_ID, {
      retainAnswered: true,
      provider: message.provider,
      changed: message.what === 'login' ? 'sign-ins' : 'connections',
    })
    void lists.reread(message.provider, { leavingServers: true })
  })
}
