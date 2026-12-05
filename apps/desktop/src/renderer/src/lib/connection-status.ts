import type { AuthState } from '../../../shared/runtime-ipc'

/** Where a connection stands, in the words its Providers row and every picker show. */
export function connectionStatus(
  /** Whether the connection's kind is set up by sign-in; `undefined` until its kinds are read. */
  signsIn: boolean | undefined,
  auth: AuthState | null | undefined,
): string {
  if (auth?.state === 'usable') return 'Ready'
  if (auth?.state === 'unknown') return "Couldn't check"
  if (auth?.state !== 'absent' && auth?.state !== 'stale') return 'Not checked'
  if (signsIn === undefined) return 'Not checked'
  if (signsIn) return 'Needs sign-in'
  return auth.state === 'stale' ? 'Key refused' : 'API key needs attention'
}
