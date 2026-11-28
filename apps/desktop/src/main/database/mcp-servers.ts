import type { ExternalMcpServerReach, ExternalMcpServerRow } from '../../shared/external-mcp'
import type { McpServerRequestEnding } from '../../shared/mcp-server-requests'
import type { McpServerRequestSettledEvent } from '../../shared/conversation-events'
import type { ActedBy } from '../../shared/who-did-it'

/**
 * What the host knows about the conversation that asked, read just before a command that may
 * append to its ledger. `starting`: a start under way holds its first ordinal, so nothing is
 * appended. `runsFrom`: the running session's next ordinal, which the append never goes below.
 */
export interface TheAsker {
  readonly conversation: string
  readonly starting: boolean
  readonly runsFrom: number | null
}

/** A request's settled row as it was appended, for the host to show once the command has resolved. */
export interface SettledRowAppended {
  readonly ordinal: number
  readonly at: number
  readonly event: McpServerRequestSettledEvent
}

/**
 * The host's own step for a settled row, run synchronously once its transaction has committed and
 * before the command resolves, so nothing the host does next can take the row's ordinal first: it
 * moves the running session's counter past the row and shows it. Once the writer runs on its own
 * worker, this runs as the reply is handled, before its promise resolves.
 */
type Appended = (appended: SettledRowAppended) => void

interface ApproveARequest {
  readonly requestId: string
  readonly name: string
  readonly url: string
  readonly reach: ExternalMcpServerReach
  readonly agents: readonly string[]
  readonly offered: readonly string[]
  readonly by: ActedBy
  readonly at: number
  readonly asker: TheAsker
  /** Called once the settled row has committed, before the command resolves: see {@link Appended}. */
  readonly onAppended: Appended
}

/** What an approval's one transaction came to. Only `approved` wrote anything. */
export type RequestApproval =
  | { readonly is: 'gone' }
  | { readonly is: 'starting' }
  | { readonly is: 'taken'; readonly why: string }
  | { readonly is: 'superseded' }
  | {
      readonly is: 'approved'
      readonly row: ExternalMcpServerRow
      readonly granted: readonly string[] | null
      readonly notGiven: readonly string[]
      readonly appended: SettledRowAppended
    }

interface SettleARequest {
  readonly requestId: string
  readonly name: string
  readonly ending: Exclude<McpServerRequestEnding, 'approved'>
  readonly by: ActedBy
  readonly said: Pick<McpServerRequestSettledEvent, 'why'>
  /** Who a `superseded` ending names when the request's name was registered meanwhile. */
  readonly supersededBy: ActedBy
  readonly at: number
  readonly asker: TheAsker
  readonly onAppended: Appended
}

/** What settling one request came to. Only `settled` wrote anything; `as` is the ending written. */
type RequestSettling =
  | {
      readonly is: 'settled'
      readonly as: McpServerRequestEnding
      readonly appended: SettledRowAppended
    }
  | { readonly is: 'gone' }
  | { readonly is: 'starting' }

/**
 * The workspace's external MCP servers and the requests to register one, as awaited named
 * commands (card 327). Each command is one transaction: what it reads to decide runs inside it.
 */
export interface McpServerBook {
  /** Replace the servers one identity is associated with; `false` when no agent has that name. */
  setExternalMcpServers(profileSlug: string, serverIds: readonly string[]): Promise<boolean>
  /** Register a server a person added; `null` when that name is taken. */
  registerExternalMcpServer(said: {
    readonly name: string
    readonly url: string
    readonly reach: ExternalMcpServerReach
  }): Promise<ExternalMcpServerRow | null>
  /** Remove a server and every grant naming it; `false` when there was no such row. */
  removeExternalMcpServer(serverId: string): Promise<boolean>
  /**
   * Approve a request still waiting: its address held by no other name and its name free, then
   * the server's row, the grants for the agents it named, and its settled row. Anything that fails
   * rolls all of it back.
   */
  approveARequest(said: ApproveARequest): Promise<RequestApproval>
  /**
   * End a request still waiting other than by registering it. When its name has been registered
   * meanwhile, it ends as `superseded` whatever the ending asked for.
   */
  settleARequest(said: SettleARequest): Promise<RequestSettling>
}
