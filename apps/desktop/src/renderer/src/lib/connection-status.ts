import type { ProviderConnection } from '@brobot2/shared'
import type { AuthState } from '../../../shared/runtime-ipc'

/** Where a connection stands, in the words its Providers row and every picker show. */
export function connectionStatus(
  method: ProviderConnection['authMethod'],
  auth: AuthState | null | undefined,
): string {
  if (auth?.state === 'usable') return 'Ready'
  if (auth?.state === 'unknown') return "Couldn't check"
  if (auth?.state !== 'absent' && auth?.state !== 'stale') return 'Not checked'
  if (method !== 'api-key') return 'Needs sign-in'
  return auth.state === 'stale' ? 'Key refused' : 'API key needs attention'
}
