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

/**
 * The row since which an agent works with no turn open, as while it compacts, or null. Each time it
 * works begins with a row of its own, so a stop recorded after this one is meant for this work.
 */
export function worksWithoutATurnSince(
  store: Pick<SessionStore, 'theOpenTurn' | 'newestOfType'>,
  sessionId: string,
): number | null {
  if (store.theOpenTurn(sessionId) !== null) return null
  const heard = store.newestOfType?.(sessionId, 'status')
  return heard?.event.type === 'status' && heard.event.state === 'working' ? heard.ordinal : null
}

export function serverStopIsPending(
  store: Pick<SessionStore, 'theOpenTurn' | 'howATurnEnded' | 'newestOfType'>,
  sessionId: string,
): boolean {
  const turn = store.theOpenTurn(sessionId)
  if (turn !== null) return store.howATurnEnded(sessionId, turn.id)?.stopAsked === true
  const since = worksWithoutATurnSince(store, sessionId)
  const asked = store.newestOfType?.(sessionId, 'work_interrupted')?.ordinal
  return since !== null && asked !== undefined && asked > since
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

/** The picker's reason, and a give's, for a move between this computer and a server. */
export const STAYS_ON_ITS_MACHINE = 'That conversation stays on its machine.'

/** What a give is told when it names another connection for a conversation that has started. */
export const aConversationKeepsItsConnection = (recorded: string | null): string =>
  `That conversation keeps ${recorded ?? 'its current connection'}; give it again without connectionId, or ask a person to move it.`

/** The connection a conversation is on: its live one, else the one recorded, even if removed. */
export function theConnectionAConversationIsOn(
  door: RuntimeHostDeps['door'],
  provider: Provider,
  recorded: string | null,
  live: ProviderConnection | undefined,
): ProviderConnection | undefined {
  return (
    live ??
    door.recorded().find((one) => one.id === recorded) ??
    (recorded === null ? undefined : door.removed(provider, recorded))
  )
}

/** It can't move to another machine, so there is no other connection to pick for it. */
export const ITS_SERVER_WAS_REMOVED = 'This server was removed. Start a new conversation to go on.'

export const itsServerWasRemoved = (
  door: RuntimeHostDeps['door'],
  provider: Provider,
  connectionId: string,
): boolean => onAServer(door.removed(provider, connectionId))

/** Native conversation state is kept on its original machine and server connection. */
export function staysOnItsMachine(
  current: ProviderConnection | undefined,
  next: ProviderConnection,
): boolean {
  return current?.id === next.id || (!onAServer(current) && !onAServer(next))
}
