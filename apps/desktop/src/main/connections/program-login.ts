import {
  compatibilityConnectionId,
  onAServer,
  SUPPORTED_PROVIDERS,
  type Provider,
  type ProviderConnection,
} from '@brobot2/shared'

/** Of these connections, the ids a change to the program's own login reaches. */
export function reachedByTheProgramLogin(
  connections: readonly ProviderConnection[],
): ReadonlySet<string> {
  return new Set(
    connections
      .filter((one) => one.authMethod === 'sign-in' && !onAServer(one))
      .map((one) => one.id),
  )
}

/**
 * Whether a connection runs on a key, from how it signs in: a recorded one, one removed since, or a
 * built-in id before it was ever recorded. `undefined` where nothing knows the id.
 */
export function runsOnAKeyOver(
  recorded: () => readonly ProviderConnection[],
  removed: (provider: Provider, connectionId: string) => ProviderConnection | undefined,
): (connectionId: string) => boolean | undefined {
  // How a connection signs in never changes under its id, so one that was found is not read again:
  // the host asks on every turn.
  const keyed = new Map<string, boolean>()
  return (connectionId) => {
    const known = keyed.get(connectionId)
    if (known !== undefined) return known
    const record =
      recorded().find((one) => one.id === connectionId) ??
      SUPPORTED_PROVIDERS.map((provider) => removed(provider, connectionId)).find(Boolean)
    if (record) {
      keyed.set(connectionId, record.authMethod === 'api-key')
      return record.authMethod === 'api-key'
    }
    for (const provider of SUPPORTED_PROVIDERS)
      for (const method of ['sign-in', 'api-key'] as const)
        if (connectionId === compatibilityConnectionId(provider, method))
          return method === 'api-key'
    return undefined
  }
}
