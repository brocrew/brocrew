import { executeRuntimeCommand } from '../../src/main/runtime/ipc'
import type { RuntimeHost } from '../../src/main/runtime/runtime-host'
import { createSessionStore } from '../../src/renderer/src/lib/session-store'
import type { SessionStore } from '../../src/renderer/src/lib/session-store-contract'
import type {
  ProviderAnswerAck,
  ResumedSession,
  SessionLiveness,
} from '../../src/shared/runtime-ipc'
import type { RecordingSink } from './host-fixture'
import { fakeBridge } from './session-store-double'

/** A window's session store, fed what the host sends that window's sink. */
export function aWindow(app: RuntimeHost, sink: RecordingSink): SessionStore {
  const bridge = fakeBridge()
  bridge.look = async (input) =>
    (await executeRuntimeCommand(app, sink, { kind: 'look', ...input })) as ResumedSession
  bridge.startAndSend = async (input) =>
    (await executeRuntimeCommand(app, sink, {
      kind: 'startAndSend',
      ...input,
    })) as Awaited<ReturnType<typeof bridge.startAndSend>>
  bridge.respondPermission = async (input) =>
    (await executeRuntimeCommand(app, sink, {
      kind: 'respondPermission',
      ...input,
    })) as ProviderAnswerAck
  bridge.stopLooking = async (input) => app.stopLooking(input.sessionId, sink.ownerId)
  const send = sink.send.bind(sink)
  sink.send = (message) => {
    send(message)
    bridge.__emit(message.sessionId, message.ordinal, message.event, message.at)
  }
  const sendLiveness = sink.sendLiveness.bind(sink)
  sink.sendLiveness = (message) => {
    sendLiveness(message)
    const { state, ...rest } = message.liveness
    bridge.__liveness(message.sessionId, state as 'live', rest as Partial<SessionLiveness>, message)
  }
  return createSessionStore(bridge)
}
