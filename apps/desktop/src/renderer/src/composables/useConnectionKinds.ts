import type { ClientProviderApi } from '../../../shared/client-provider-api'
import { useClientProviders } from '../client-provider/injection'
import { connectionKindsOf } from '../lib/connection-kinds'

/** The window's reading of each provider's kinds of connection. */
export const useConnectionKinds = (
  client: Pick<ClientProviderApi, 'connectionKinds'> = useClientProviders(),
) => connectionKindsOf(client)
