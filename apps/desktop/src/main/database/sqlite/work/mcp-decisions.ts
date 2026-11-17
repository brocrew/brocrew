import type { SessionStore } from '../../../db/session-store'
import { foldProfileName } from '../../../../shared/runtime-ipc'
import type { RuntimeEventMessage } from '../../../../shared/runtime-ipc'
import type {
  McpServerRequestEnding,
  McpServerRequestSettledEvent,
} from '../../../../shared/mcp-server-requests'
import type { ActedBy } from '../../../../shared/who-did-it'
import type { McpAskerRecording, WorkCommands } from '../../work'
import { mcpAddressKey } from './mcp-address'
import { createRecordedWorkProjection } from './recorded-window'

class AskerIsStarting extends Error {}

function appendSettlement(
  store: SessionStore,
  conversation: string,
  requestId: string,
  ending: McpServerRequestEnding,
  by: ActedBy,
  said: Pick<McpServerRequestSettledEvent, 'offered' | 'notGiven' | 'why'>,
  asker: McpAskerRecording,
  now: () => number,
): RuntimeEventMessage | null {
  if (asker.is === 'starting') return null
  const event: McpServerRequestSettledEvent = {
    type: 'mcp_server_request_settled',
    requestId,
    ending,
    by,
    ...said,
  }
  const ordinal = Math.max(asker.minimumOrdinal, store.nextOrdinal(conversation))
  const at = now()
  store.append(conversation, ordinal, event, at)
  return { sessionId: conversation, ordinal, at, event }
}

export function createSqliteMcpDecisionCommands(
  store: SessionStore,
  now: () => number = Date.now,
): Pick<WorkCommands, 'recordMcpApproval' | 'recordMcpSettlement'> {
  const stillWaiting = (requestId: string): boolean =>
    store.mcpServerRequestsWaiting().some((one) => one.requested.requestId === requestId)

  return {
    async recordMcpApproval({ waiting, offered, by, asker, recordedWindows }) {
      const project = createRecordedWorkProjection(store, recordedWindows)
      const asked = waiting.requested
      const reach = asked.whoGetsIt === 'everyone' ? 'everyone' : 'restricted'
      try {
        const done = store.atomically(() => {
          if (!stillWaiting(asked.requestId)) return { is: 'gone' as const }
          const there = store
            .externalMcpServers()
            .find((one) => mcpAddressKey(one.url) === mcpAddressKey(asked.url))
          if (there !== undefined && foldProfileName(there.name) !== foldProfileName(asked.name)) {
            return {
              is: 'taken' as const,
              why: `a server at ${asked.url} is already registered, as “${there.name}”`,
            }
          }
          const row = store.registerExternalMcpServer({ name: asked.name, url: asked.url, reach })
          if (row === null) return { is: 'superseded' as const }
          const grants =
            reach === 'everyone'
              ? null
              : store.grantExternalMcpServer(row.name, asked.agents ?? [])
          if (reach !== 'everyone' && grants === null)
            throw new Error(`${row.name} is not registered`)
          const notGiven = grants?.missing ?? []
          const entry = appendSettlement(
            store,
            waiting.conversation,
            asked.requestId,
            'approved',
            by,
            { offered, ...(notGiven.length === 0 ? {} : { notGiven }) },
            asker,
            now,
          )
          if (entry === null) throw new AskerIsStarting()
          return { is: 'approved' as const, row, granted: grants?.granted ?? null, notGiven, entry }
        })
        return done.is === 'approved' ? { ...done,
          entry: project(done.entry),
        } : done
      } catch (error) {
        if (error instanceof AskerIsStarting) return { is: 'starting' }
        throw error
      }
    },

    async recordMcpSettlement({ waiting, ending, by, said, asker, recordedWindows }) {
      const project = createRecordedWorkProjection(store, recordedWindows)
      const { requestId, name } = waiting.requested
      const done = store.atomically(() => {
        if (!stillWaiting(requestId)) return { is: 'gone' as const }
        const takenDown =
          ending !== 'superseded' &&
          store.externalMcpServers().some((one) => foldProfileName(one.name) === foldProfileName(name))
        const as = takenDown ? 'superseded' : ending
        const entry = appendSettlement(
          store,
          waiting.conversation,
          requestId,
          as,
          takenDown ? { who: 'a-person' } : by,
          takenDown ? {} : said,
          asker,
          now,
        )
        return entry === null ? { is: 'starting' as const } : { is: 'settled' as const, as, entry }
      })
      return done.is === 'settled' ? { ...done,
        entry: project(done.entry),
      } : done
    },
  }
}
