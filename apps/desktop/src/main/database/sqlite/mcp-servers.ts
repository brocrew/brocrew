import { foldProfileName } from '../../db/identity'
import type { SessionStore } from '../../db/session-store'
import { theAddressOf } from '../../../shared/external-mcp'
import type { McpServerRequestSettledEvent } from '../../../shared/conversation-events'
import type { McpServerBook, RequestApproval, SettledRowAppended, TheAsker } from '../mcp-servers'

export type McpServerStore = Pick<
  SessionStore,
  | 'append'
  | 'atomically'
  | 'externalMcpServers'
  | 'grantExternalMcpServer'
  | 'mcpServerRequestsWaiting'
  | 'nextOrdinal'
  | 'registerExternalMcpServer'
  | 'removeExternalMcpServer'
  | 'setExternalMcpServers'
>

/** Thrown inside an approval's transaction so it rolls back when its asker is starting. */
class TheAskerIsStarting extends Error {}

/** The MCP server book over today's synchronous store, each command in one transaction. */
export function createSqliteMcpServerBook(store: McpServerStore): McpServerBook {
  const stillWaiting = (requestId: string): boolean =>
    store.mcpServerRequestsWaiting().some((one) => one.requested.requestId === requestId)
  const itsNameIsRegistered = (name: string): boolean => {
    const folded = foldProfileName(name)
    return store.externalMcpServers().some((one) => foldProfileName(one.name) === folded)
  }
  /**
   * Append a request's settled row to the asking conversation's ledger at its next ordinal, never
   * below the running session's. `starting` when a start under way holds its first ordinal.
   */
  const appendTheSettledRow = (
    asker: TheAsker,
    event: McpServerRequestSettledEvent,
    at: number,
  ): SettledRowAppended | 'starting' => {
    if (asker.starting) return 'starting'
    const next = store.nextOrdinal(asker.conversation)
    const ordinal = asker.runsFrom === null ? next : Math.max(asker.runsFrom, next)
    store.append(asker.conversation, ordinal, event, at)
    return { ordinal, at, event }
  }
  return {
    async setExternalMcpServers(profileSlug, serverIds) {
      return store.setExternalMcpServers(profileSlug, serverIds)
    },
    async registerExternalMcpServer(said) {
      return store.registerExternalMcpServer({ name: said.name, url: said.url, reach: said.reach })
    },
    async removeExternalMcpServer(serverId) {
      return store.removeExternalMcpServer(serverId)
    },
    async approveARequest(said) {
      let done: RequestApproval
      try {
        done = store.atomically((): RequestApproval => {
          if (!stillWaiting(said.requestId)) return { is: 'gone' }
          // A second name for a registered address could reach agents the first one does not.
          const there = store
            .externalMcpServers()
            .find((one) => theAddressOf(one.url) === theAddressOf(said.url))
          if (there !== undefined && foldProfileName(there.name) !== foldProfileName(said.name)) {
            return {
              is: 'taken',
              why: `a server at ${said.url} is already registered, as “${there.name}”`,
            }
          }
          const row = store.registerExternalMcpServer({
            name: said.name,
            url: said.url,
            reach: said.reach,
          })
          // A name an agent's request holds is taken only at the person's Add form.
          if (row === null) return { is: 'superseded' }
          const grants =
            said.reach === 'everyone' ? null : store.grantExternalMcpServer(row.name, said.agents)
          if (said.reach !== 'everyone' && grants === null)
            throw new Error(`${row.name} is not registered`)
          const notGiven = grants?.missing ?? []
          const appended = appendTheSettledRow(
            said.asker,
            {
              type: 'mcp_server_request_settled',
              requestId: said.requestId,
              ending: 'approved',
              by: said.by,
              offered: said.offered,
              ...(notGiven.length === 0 ? {} : { notGiven }),
            },
            said.at,
          )
          if (appended === 'starting') throw new TheAskerIsStarting()
          return { is: 'approved', row, granted: grants?.granted ?? null, notGiven, appended }
        })
      } catch (error) {
        if (error instanceof TheAskerIsStarting) return { is: 'starting' }
        throw error
      }
      if (done.is === 'approved') said.onAppended(done.appended)
      return done
    },
    async settleARequest(said) {
      const settled = store.atomically(() => {
        if (!stillWaiting(said.requestId)) return { is: 'gone' as const }
        const takenDown = said.ending !== 'superseded' && itsNameIsRegistered(said.name)
        const as = takenDown ? ('superseded' as const) : said.ending
        const appended = appendTheSettledRow(
          said.asker,
          takenDown
            ? {
                type: 'mcp_server_request_settled',
                requestId: said.requestId,
                ending: 'superseded',
                by: said.supersededBy,
              }
            : {
                type: 'mcp_server_request_settled',
                requestId: said.requestId,
                ending: said.ending,
                by: said.by,
                ...said.said,
              },
          said.at,
        )
        if (appended === 'starting') return { is: 'starting' as const }
        return { is: 'settled' as const, as, appended }
      })
      if (settled.is === 'settled') said.onAppended(settled.appended)
      return settled
    },
  }
}
