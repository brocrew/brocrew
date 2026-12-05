import { additionalConnectionId, compatibilityConnectionId } from '@brobot2/shared'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { SessionSettingsDisclosure } from '../../shared/model-choice-contracts'
import type { CatalogueConnections } from '../models/catalogues'
import type { RuntimeHostDeps } from '../runtime/host-dependencies'

/** Return declared metadata only, without invoking a provider or credential operation. */
export function providerConnections(
  deps: Pick<RuntimeHostDeps, 'door'>,
): readonly ProviderConnection[] {
  return deps.door.recorded().map((row) => ({
    id: row.id,
    provider: row.provider,
    name: row.name,
    ...(row.description === undefined ? {} : { description: row.description }),
    authMethod: row.authMethod,
    credentialSource: row.credentialSource,
    baseUrl: row.baseUrl,
    enabled: row.enabled,
    contractVersion: row.contractVersion,
  }))
}

/** The selected mode, or legacy saved-key precedence when no connection was captured. */
export function aKeyIsSaved(
  deps: Pick<RuntimeHostDeps, 'apiKeys' | 'door'>,
  provider: Provider,
  connection?: ProviderConnection,
): boolean {
  if (connection !== undefined) return deps.door.runsOnAKey(connection.id) === true
  try {
    return deps.apiKeys?.status(provider).set === true
  } catch {
    return true
  }
}

/** Whether the connection a running session captured takes a key. */
export function itsConnectionTakesAKey(
  deps: Pick<RuntimeHostDeps, 'apiKeys' | 'door'>,
  session: { readonly provider: Provider; readonly connection: ProviderConnection },
): boolean {
  return aKeyIsSaved(deps, session.provider, session.connection)
}

export function freshConnectionId(
  deps: { readonly store: Pick<RuntimeHostDeps['store'], 'modelChoiceOf'> },
  provider: Provider,
  profileId: string,
  requested?: string,
): string | undefined {
  if (requested !== undefined) return requested
  const choice = deps.store.modelChoiceOf(profileId)
  return choice?.provider === provider ? choice.connectionId : undefined
}

/** Compare the next recorded route with the route captured by this running life. */
export function nextConnectionPick(
  deps: Pick<RuntimeHostDeps, 'store'>,
  sessionId: string,
  current: ProviderConnection,
): SessionSettingsDisclosure['nextConnection'] {
  const connectionId = deps.store.connectionOf(sessionId)
  if (connectionId == null || connectionId === current.id) return undefined
  const row = deps.store.whatItRunsOn(sessionId)
  return { connectionId, model: row?.model ?? null, effort: row?.reasoningEffort ?? null }
}

/**
 * What the model catalogue reads of connections: the one an unnamed ask is on, and a revision that
 * moves when that connection's saved key changes. A finished sign-in forgets its list instead.
 */
export function catalogueConnections(
  deps: () => Pick<RuntimeHostDeps, 'door' | 'apiKeys'>,
): CatalogueConnections {
  return {
    of: (provider) => {
      try {
        return deps().door.chosen(provider).id
      } catch {
        // An unusable record is the probe's to report, in its own words.
        return undefined
      }
    },
    builtIns: (provider) =>
      (['sign-in', 'api-key'] as const).map((method) =>
        compatibilityConnectionId(provider, method),
      ),
    keepsToItsOwnList: (provider, connectionId) =>
      additionalConnectionId(provider, connectionId) !== undefined ||
      connectionId === compatibilityConnectionId(provider, 'api-key'),
    // With no connection named, the store answers for the built-in key, whose route an unresolved
    // list takes.
    revision: (provider, connectionId) => deps().apiKeys?.revision?.(provider, connectionId) ?? 0,
  }
}
