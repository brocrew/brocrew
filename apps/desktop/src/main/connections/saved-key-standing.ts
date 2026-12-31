import type { AuthState } from '@brobot2/runtime'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type { Provider, ProviderConnection, ServerTarget } from '@brobot2/shared'
import { KEY_CANNOT_PAY, KEY_REJECTED, SAVED_KEY_UNREADABLE } from '../../shared/api-key-error'
import type { ApiKeyStatus, ProviderProgramStanding } from '../../shared/runtime-ipc'
import type { KeyRefusals } from './key-refusals'
import type { ServerState } from '@brobot2/shared/remote-server'
import type { ServerLink } from './server-link'

/** Where a connection stands by what Connections itself knows, and whether a picker offers it. */
export interface OwnStanding {
  readonly offered: boolean
  readonly auth: AuthState
}

/** What the app knows of its saved keys. */
export interface SavedKeys {
  status(provider: Provider, connectionId: string): ApiKeyStatus
  refreshStatus?(provider: Provider, connectionId: string): Promise<ApiKeyStatus>
}

/**
 * What Connections itself knows of where a connection stands: for one that takes a key, from what is
 * saved and what was refused; `null` for any other, which the program's check answers.
 */
export function ownStandingOf(
  connection: Pick<ProviderConnection, 'id' | 'provider' | 'authMethod' | 'sshHost'> | undefined,
  keys: SavedKeys | undefined,
  refusals: KeyRefusals,
  servers?: {
    readonly link: ServerLink | undefined
    /** Servers that answered ready since this app started: only those can be Disconnected. */
    readonly reached?: Set<string>
    /** How a version of a provider's program stands against the versions tested, where it can say. */
    readonly programStanding?: (
      provider: Provider,
      version: string,
    ) => ProviderProgramStanding | undefined
    /** Ends a server's check before it answers. */
    readonly signal?: AbortSignal
  },
): Promise<OwnStanding> | null {
  if (connection?.sshHost != null)
    return serverStandingOf(
      { host: connection.sshHost, connection: connection.id, provider: connection.provider },
      servers?.link,
      servers?.reached,
      servers?.programStanding,
      servers?.signal,
    )
  if (connection?.authMethod !== 'api-key') return null
  return standingOfItsKey(connection.provider, connection.id, keys, refusals)
}

async function standingOfItsKey(
  provider: Provider,
  connectionId: string,
  keys: SavedKeys | undefined,
  refusals: KeyRefusals,
): Promise<OwnStanding> {
  const key = await (keys?.refreshStatus?.(provider, connectionId) ??
    keys?.status(provider, connectionId))
  if (!key?.set) return { offered: false, auth: { state: 'absent', reason: 'Save an API key.' } }
  return { offered: true, auth: stateOf(key, refusals.against(connectionId, key.setAt)) }
}

function stateOf(key: ApiKeyStatus, held: ReturnType<KeyRefusals['against']>): AuthState {
  if (!key.inUse) return { state: 'absent', reason: key.unreadableReason ?? SAVED_KEY_UNREADABLE }
  if (held.rejected) return { state: 'stale', reason: KEY_REJECTED }
  if (held.unpaidAt !== undefined) return { state: 'absent', reason: KEY_CANNOT_PAY }
  return { state: 'usable', login: 'api-key', expiresAt: null }
}

/** How a server connection stands, in the terms every connection's status uses. */
async function serverStandingOf(
  of: ServerTarget,
  link: ServerLink | undefined,
  reached: Set<string> = new Set(),
  programStanding?: (provider: Provider, version: string) => ProviderProgramStanding | undefined,
  signal?: AbortSignal,
): Promise<OwnStanding> {
  // A check that fails outright answers as one that cannot connect, with what it said.
  const answer: ServerState =
    link === undefined
      ? { state: 'cannot-connect', reason: 'This build cannot reach servers.' }
      : await link.check(of, signal).catch((error: unknown): ServerState => ({
          state: 'cannot-connect',
          reason: errorMessage(error),
        }))
  const { state, reason, command, version } = answer
  const said = command === undefined ? {} : { command }
  const standing = version === undefined ? undefined : programStanding?.(of.provider, version)
  const program =
    version === undefined || standing === undefined ? {} : { serverProgram: { version, standing } }
  if (state === 'ready') {
    reached.add(of.connection)
    return {
      offered: true,
      auth: { state: 'usable', login: 'account', expiresAt: null, ...program },
    }
  }
  // A link that fails on a server that answered ready is a dropped link; what a reachable server
  // answered (an update to wait for, a setup failure) keeps its own reason, as on one never reached.
  if (state === 'cannot-connect' && answer.linkFailed && reached.has(of.connection))
    return {
      offered: false,
      auth: { state: 'unknown', reason: 'Disconnected.', server: 'disconnected' },
    }
  if (state === 'cannot-connect') {
    const link = answer.linkFailed
      ? {
          linkFailed: true as const,
          ...(answer.hint === undefined ? {} : { hint: answer.hint }),
        }
      : {}
    const printed = answer.printed === undefined ? {} : { printed: answer.printed }
    return {
      offered: false,
      auth: { state: 'unknown', reason, server: state, ...said, ...printed, ...link },
    }
  }
  return { offered: false, auth: { state: 'absent', reason, server: state, ...said, ...program } }
}
