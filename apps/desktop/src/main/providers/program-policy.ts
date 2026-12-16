import {
  providerRecord,
  SUPPORTED_PROVIDERS,
  type Provider,
  type ProviderConnection,
} from '@brobot2/shared'
import type { ProviderVersion } from '@brobot2/runtime/provider-module'
export type { ProviderProgramOperations } from '@brobot2/runtime/provider-module'

/**
 * How long a program gets to say its version; SIGKILL after it, as `--version` has nothing to clean
 * up. A large program read for the first time (on Windows, scanned first) can take seconds before it
 * prints anything.
 */
export const VERSION_TIMEOUT_MS = 15_000

type VersionReaders = Readonly<
  Partial<Record<Provider, (connection?: ProviderConnection) => Promise<ProviderVersion>>>
>

function readVersion(
  readers: VersionReaders,
  provider: Provider,
  connection?: ProviderConnection,
): Promise<ProviderVersion> {
  const read = readers[provider]
  return read === undefined
    ? Promise.resolve<ProviderVersion>({
        version: null,
        reason: 'This provider does not publish a program version.',
      })
    : connection === undefined
      ? read()
      : read(connection)
}

/** Start each read in registry order, then retain the existing ordered await and output keys. */
export function orderedProgramVersions(
  readers: VersionReaders,
): (connection?: ProviderConnection) => Promise<Readonly<Record<Provider, ProviderVersion>>> {
  return async (connection) => {
    const pending = providerRecord((provider) =>
      readVersion(readers, provider, connection?.provider === provider ? connection : undefined),
    )
    const answer = {} as Record<Provider, ProviderVersion>
    for (const provider of SUPPORTED_PROVIDERS) answer[provider] = await pending[provider]
    return answer
  }
}

/** One provider's version for one connection, read by that provider's own bound reader only. */
export function programVersionOf(readers: VersionReaders) {
  return (connection: ProviderConnection) => readVersion(readers, connection.provider, connection)
}
