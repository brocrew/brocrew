import type { SessionStore } from '../../../db/session-store'
import { foldProfileName } from '../../../../shared/runtime-ipc'
import type { RuntimeEventMessage } from '../../../../shared/runtime-ipc'
import type {
  McpServerRequestEnding,
  McpServerRequestSettledEvent,
} from '../../../../shared/mcp-server-requests'
import type { ActedBy } from '../../../../shared/who-did-it'
import type { McpAskerRecording, RecordMcpSettlementInput, RecordedMcpSettlement, WorkCommands } from '../../work'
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
): Pick<WorkCommands, 'registerManualMcpServer' | 'mcpServerNameIsRegistered' | 'mcpServerRequest' | 'mcpAskerReceivesServer' | 'recordMcpApproval' | 'recordMcpSettlement' | 'takeDownMcpRequest'> {
  const stillWaiting = (requestId: string): boolean =>
    store.mcpServerRequestsWaiting().some((one) => one.requested.requestId === requestId)

  function settleNative({ waiting, ending, by, said, asker }: RecordMcpSettlementInput): RecordedMcpSettlement {
    const { requestId, name } = waiting.requested
    return store.atomically(() => {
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
  }

  return {
    async mcpAskerReceivesServer(asker, name) {
      const profile = store.recordedOne(asker)?.profileId ?? null
      return profile !== null && store.externalMcpServersFor(profile).some((server) => server.name === name)
    },

    async mcpServerRequest(requestId) {
      const waiting = store.mcpServerRequestsWaiting()
        .find((one) => one.requested.requestId === requestId) ?? null
      return waiting === null
        ? { is: 'gone', wasMade: store.mcpServerRequestWasMade(requestId) }
        : { is: 'waiting', waiting }
    },

    async mcpServerNameIsRegistered(name) {
      const folded = foldProfileName(name)
      return store.externalMcpServers().some((one) => foldProfileName(one.name) === folded)
    },

    async registerManualMcpServer(input) {
      const row = store.registerExternalMcpServer(input)
      if (row === null) return { row }
      try {
        return { row, waiting: { is: 'ready', requests: store.mcpServerRequestsWaiting() } }
      } catch (cause) {
        return { row, waiting: { is: 'failed', cause } }
      }
    },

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
        if (done.is === 'approved') return { ...done, entry: project(done.entry) }
        if (done.is === 'gone') return done
        // The original negative ending is a separate transaction in this same unsuspended invocation.
        const ended = settleNative({ waiting,
          ending: done.is === 'taken' ? 'could-not-register' : 'superseded',
          by: done.is === 'taken' ? by : { who: 'a-person' },
          said: done.is === 'taken' ? { why: done.why } : {}, asker,
        })
        if (ended.is !== 'settled') return ended
        const entry = project(ended.entry)
        return done.is === 'taken' && ended.as !== 'superseded'
          ? { is: 'settled', as: 'could-not-register', why: done.why, entry }
          : { is: 'settled', as: 'superseded', entry }
      } catch (error) {
        if (error instanceof AskerIsStarting) return { is: 'starting' }
        throw error
      }
    },

    async recordMcpSettlement(input) {
      const project = createRecordedWorkProjection(store, input.recordedWindows)
      const done = settleNative(input)
      return done.is === 'settled' ? { ...done, entry: project(done.entry) } : done
    },

    async takeDownMcpRequest({ requestId, asker, recordedWindows }) {
      const project = createRecordedWorkProjection(store, recordedWindows)
      const waiting = store
        .mcpServerRequestsWaiting()
        .find((one) => one.requested.requestId === requestId)
      if (waiting === undefined)
        return { is: 'gone' as const, wasMade: store.mcpServerRequestWasMade(requestId) }
      if (
        !store
          .externalMcpServers()
          .some((one) => foldProfileName(one.name) === foldProfileName(waiting.requested.name))
      )
        return { is: 'free' as const }
      const done = settleNative({
        waiting,
        ending: 'superseded',
        by: { who: 'a-person' },
        said: {},
        asker,
      })
      if (done.is !== 'settled') {
        // The preflight found this request; the second gone cut needs no wasMade read.
        return done.is === 'gone'
          ? { is: 'gone' as const, wasMade: true }
          : { is: 'starting' as const }
      }
      return { ...done, as: 'superseded' as const, entry: project(done.entry) }
    },
  }
}
