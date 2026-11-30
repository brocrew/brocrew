import { capabilitiesFor, ExternalMcpDiscoveryError, type ExternalMcpReach } from '@brobot2/runtime'
import { type Provider } from '@brobot2/shared'
import { type AnswerAck } from '../../../shared/runtime-ipc'
import type { SessionStore } from '../../db/session-store'
import type { ActedBy } from '../../../shared/who-did-it'
import { type McpServerRequestEnding } from '../../../shared/mcp-server-requests'

/** Registered servers for an app profile on a provider that supports them. */
function externalMcpContext(
  store: SessionStore,
  provider: Provider,
  profileSlug: string | null,
): { externalMcp?: ExternalMcpReach } {
  if (capabilitiesFor(provider).externalMcpServers.state !== 'available') return {}
  if (profileSlug === null) return {}
  const servers = store.externalMcpServers()
  if (servers.length === 0) return {}
  return {
    externalMcp: {
      servers: servers.map((one) => ({ name: one.name, url: one.url })),
    },
  }
}

/**
 * A server to be registered could not be asked what it offers, so nothing was registered. A class,
 * so a person's approval of an agent's request can keep the request open to be approved again.
 */
class ServerNotReached extends Error {
  constructor(url: string, cause: unknown) {
    const kind = cause instanceof ExternalMcpDiscoveryError ? cause.kind : 'unreadable'
    const status = cause instanceof ExternalMcpDiscoveryError ? cause.status : null
    const words =
      kind === 'unreachable'
        ? `Couldn't reach the server at ${url}. Check that it's running and try again.`
        : kind === 'timeout'
          ? `The server at ${url} didn't answer in time. Nothing was registered.`
          : kind === 'refused'
            ? `The server at ${url} refused the MCP check${status === null ? '' : ` (HTTP ${status})`}. Nothing was registered.`
            : `Couldn't read the server's MCP reply at ${url}. Nothing was registered.`
    super(words)
  }
}

/**
 * What settling one request came to ({@link RuntimeHost.settleNow}): the ending written, and
 * whether its asker's words were kept.
 */
type RequestSettled =
  | { readonly is: 'settled'; readonly as: McpServerRequestEnding; readonly told: boolean }
  | { readonly is: 'gone' }
  | { readonly is: 'starting' }

/** How many starts in a row a piece's ending waits out, at most, for the copies it ends. */
const AN_ENDING_WAITS_OUT_STARTS = 3

/** The open copies passed up of questions about a piece, each with the conversation holding it. */
type PassedUpCopies = readonly { readonly passer: string; readonly requestId: string }[]

/** A press on a request that has already ended. */
const ANSWERED_FIRST: AnswerAck = {
  outcome: 'refused',
  reason: 'somebody answered that request first',
  stillOpen: false,
}

/** A press while the asking conversation is still starting: nothing was written. */
const ITS_ASKER_IS_STARTING: AnswerAck = {
  outcome: 'refused',
  reason:
    'the conversation that asked is starting right now, so nothing was decided. Press it again in a moment.',
  stillOpen: true,
}

/** Added to a press's answer when the asking conversation could not be told. */
const THE_ASKER_WAS_NOT_TOLD = 'BroCrew could not tell the conversation that asked.'

/** A press's answer when the person registered the request's name themselves meanwhile. */
function takenDownSays(name: string): AnswerAck {
  return {
    outcome: 'refused',
    reason: `A server called “${name}” is already registered, so this request was taken down instead.`,
    stillOpen: false,
  }
}

/**
 * The actor of a registration made at the person's Add form: that door is behind `requireAPerson`
 * on the window wire.
 */
const A_PERSON_DID_IT: ActedBy = { who: 'a-person' }

/** What a conversation's words say, as this app's notice, when a request of its was decided. */
const TOLD_ABOUT_A_SERVER_REQUEST = { appNotice: 'an-mcp-server-request-decided' } as const

/** How much of a request's own words an agent is told: one line, the card holds the rest. */
const ASKS_SAID_CHARS = 80

/** A person's answer to a request nobody is waiting on any more, in the provider's case and ours. */
const NO_LONGER_WAITING = 'the agent is no longer waiting for an answer to this'

export {
  A_PERSON_DID_IT,
  AN_ENDING_WAITS_OUT_STARTS,
  ANSWERED_FIRST,
  ASKS_SAID_CHARS,
  externalMcpContext,
  ITS_ASKER_IS_STARTING,
  NO_LONGER_WAITING,
  type PassedUpCopies,
  type RequestSettled,
  ServerNotReached,
  takenDownSays,
  THE_ASKER_WAS_NOT_TOLD,
  TOLD_ABOUT_A_SERVER_REQUEST,
}
