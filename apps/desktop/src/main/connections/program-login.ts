import type { ProviderConnection } from '@brobot2/shared'

/** Of these connections, the ids a change to the program's own login reaches. */
export function reachedByTheProgramLogin(
  connections: readonly ProviderConnection[],
): ReadonlySet<string> {
  return new Set(connections.filter((one) => one.authMethod === 'sign-in').map((one) => one.id))
}
