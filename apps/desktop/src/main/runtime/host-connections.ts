import { additionalConnectionId, compatibilityConnectionId, onAServer } from '@brobot2/shared'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { SessionSettingsDisclosure } from '../../shared/model-choice-contracts'
import type { CatalogueConnections } from '../models/catalogues'
import type { RuntimeHostDeps } from './host-dependencies'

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
    ...(row.sshHost == null ? {} : { sshHost: row.sshHost }),
    enabled: row.enabled,
  }))
}

export function freshConnectionId(
  deps: Pick<RuntimeHostDeps, 'door'> & {
    readonly store: Pick<RuntimeHostDeps['store'], 'modelChoiceOf' | 'connectionOf'>
  },
  provider: Provider,
  profileId: string,
  requested?: string,
  /** The conversation giving the work: a helper runs where the one that gave it runs. */
  giver?: string,
): string | undefined {
  if (requested !== undefined) return requested
  const giversConnection = giver === undefined ? null : deps.store.connectionOf(giver)
  const giversServer = deps.door
    .recorded()
    .find((one) => one.id === giversConnection && one.provider === provider && onAServer(one))
  if (giversServer !== undefined) return giversServer.id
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
  deps: () => Pick<RuntimeHostDeps, 'door'>,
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
    revision: (provider, connectionId) => deps().door.keys.revision(provider, connectionId),
  }
}

/** Native conversation state is kept on its original machine and server connection. */
export function staysOnItsMachine(
  current: ProviderConnection | undefined,
  next: ProviderConnection,
): boolean {
  return current?.id === next.id || (!onAServer(current) && !onAServer(next))
}
