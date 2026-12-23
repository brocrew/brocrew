import { executeRuntimeCommand } from '../../src/main/runtime/ipc'
import type { RuntimeEventSink, RuntimeHost } from '../../src/main/runtime/runtime-host'
import { createSessionStore } from '../../src/renderer/src/lib/session-store'
import type { SessionStore } from '../../src/renderer/src/lib/session-store-contract'
import type {
  ProviderAnswerAck,
  ResumedSession,
  RuntimeBridge,
  RuntimeEventMessage,
  SessionLiveness,
} from '../../src/shared/runtime-ipc'
import type { RecordingSink } from './host-fixture'
import { emptyStateReads } from './listing-of'
import { fakeBridge } from './session-store-double'
import { everythingOverTheWire } from './the-wire'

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

/** A window over a real host: its event sink, and the bridge its renderer store talks through. */
export class Window {
  readonly received: RuntimeEventMessage[] = []
  readonly resumes: ResumedSession[] = []
  private listeners: ((message: RuntimeEventMessage) => void)[] = []
  readonly sink: RuntimeEventSink

  constructor(private readonly host: RuntimeHost) {
    const listeners = (): ((message: RuntimeEventMessage) => void)[] => this.listeners
    this.sink = {
      ownerId: 'webContents:1',
      aPersonIsBehindIt: true,
      alive: true,
      send: (message) => {
        this.received.push(message)
        listeners().forEach((listener) => listener(message))
      },
      sendLiveness: () => {},
    }
  }

  bridge(): RuntimeBridge {
    const run = async <T>(kind: string, input: Record<string, unknown> = {}): Promise<T> => {
      const answered = await executeRuntimeCommand(this.host, this.sink, {
        kind,
        ...input,
      } as Parameters<typeof executeRuntimeCommand>[2])
      return structuredClone(answered) as T
    }
    const bridge: Partial<RuntimeBridge> = {
      createSession: (input) => run('createSession', { ...input }),
      resume: async (input) => {
        const handed = await run<ResumedSession>('resume', { ...input })
        this.resumes.push(handed)
        return handed
      },
      look: async (input) => {
        const handed = await run<ResumedSession>('look', { ...input })
        this.resumes.push(handed)
        return handed
      },
      onEvent: (fn) => {
        this.listeners.push(fn)
        return () => {
          this.listeners = this.listeners.filter((one) => one !== fn)
        }
      },
      onLiveness: () => () => {},
      attachOpen: () => run<ResumedSession[]>('attachOpen'),
    }
    return everythingOverTheWire({ ...emptyStateReads(), ...bridge }) as RuntimeBridge
  }
}
