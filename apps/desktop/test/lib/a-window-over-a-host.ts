import { expect } from 'vitest'
import { ClaudeQueryDouble } from './scripted-claude-query'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { RuntimeHost, type RuntimeEventSink } from '../../src/main/runtime/runtime-host'
import { executeRuntimeCommand } from '../../src/main/runtime/ipc'
import type {
  ResumedSession,
  RuntimeBridge,
  RuntimeEventMessage,
} from '../../src/shared/runtime-ipc'
import { everythingOverTheWire } from './the-wire'
import { emptyStateReads } from './listing-of'

export class FakeQuery extends ClaudeQueryDouble {
  readonly sent: unknown[] = []
}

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

export const frame = (value: Record<string, unknown>): SDKMessage => value as unknown as SDKMessage
export const REVOKED = 'Failed to authenticate. API Error: 401 OAuth access token has been revoked.'
/** Claude Code's word that its login was refused, as the last of the turn. */
export const refused = () =>
  frame({
    type: 'assistant',
    message: {
      role: 'assistant',
      model: '<synthetic>',
      content: [{ type: 'text', text: REVOKED }],
    },
    error: 'authentication_failed',
  })
/** What an agent reads once its cut-off turn goes on. */
export const GOES_ON = expect.stringMatching(/^Your turn was cut off at .*then continue\.$/)
