import {
  additionalConnectionId,
  compatibilityConnectionId,
  hasProgramSignIn,
  onAServer,
  ProviderConnectionUnavailable,
} from '@brobot2/shared'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { SessionSettingsDisclosure } from '../../shared/model-choice-contracts'
import type { CatalogueConnections } from '../models/catalogues'
import type { RuntimeHostDeps } from './host-dependencies'
import type { SessionHandle } from '@brobot2/runtime'
import type { LaunchedEvent } from '../../shared/conversation-events'
import type { ProviderConfigInfo } from '../../shared/runtime-ipc'
import type { SessionStore } from '../db/session-store'

/** What a provider with nothing set up answers where its sign-in or key would be asked about. */
export const NOTHING_SET_UP = {
  state: 'absent',
  reason: 'Add a connection in Providers.',
} as const

/**
 * Whether no connection could take a start. Only a provider with no built-in sign-in can be so;
 * its reads answer absent or empty, and the person's setup opens on them.
 */
export function nothingSetUp(door: Pick<RuntimeHostDeps['door'], 'chosen'>, provider: Provider) {
  if (hasProgramSignIn(provider)) return false
  try {
    door.chosen(provider)
    return false
  } catch (error) {
    if (error instanceof ProviderConnectionUnavailable) return true
    throw error
  }
}

export const NO_PROVIDER_CONFIG: ProviderConfigInfo = {
  home: '',
  homeEnv: '',
  model: '',
  authNote: null,
  files: [],
}

export function recordedServerLaunch(
  store: Pick<SessionStore, 'newestOfType'>,
  sessionId: string,
): LaunchedEvent['onServer'] {
  const latest = store.newestOfType?.(sessionId, 'launched')?.event
  return latest?.type === 'launched' ? latest.onServer : undefined
}

export function serverStopIsPending(
  store: Pick<SessionStore, 'theOpenTurn' | 'howATurnEnded'>,
  sessionId: string,
): boolean {
  const turn = store.theOpenTurn(sessionId)
  return turn !== null && store.howATurnEnded(sessionId, turn.id)?.stopAsked === true
}

export function whichServerStarted(
  connection: ProviderConnection,
  handle: SessionHandle,
): Pick<LaunchedEvent, 'onServer'> {
  if (
    onAServer(connection) &&
    'serverSessionKey' in handle &&
    typeof handle.serverSessionKey === 'string'
  ) {
    return { onServer: { connectionId: connection.id, serverSessionKey: handle.serverSessionKey } }
  }
  return {}
}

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
    ...(row.baseUrl === undefined ? {} : { baseUrl: row.baseUrl }),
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
      hasProgramSignIn(provider)
        ? (['sign-in', 'api-key'] as const).map((method) =>
            compatibilityConnectionId(provider, method),
          )
        : [],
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
