import { executeRuntimeCommand } from '../../src/main/runtime/ipc'
import type { RuntimeEventSink, RuntimeHost } from '../../src/main/runtime/runtime-host'
import type {
  ResumedSession,
  RuntimeBridge,
  RuntimeEventMessage,
} from '../../src/shared/runtime-ipc'
import { emptyStateReads } from './listing-of'
import { everythingOverTheWire } from './the-wire'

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
