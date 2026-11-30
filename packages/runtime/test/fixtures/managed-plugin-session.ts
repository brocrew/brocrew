import { vi } from 'vitest'
import {
  withManagedPluginAttachments,
  type ManagedPluginAttachment,
  type ManagedPluginAttachmentSource,
} from '../../src/managed-plugin-session'
import type { AgentRuntime, SessionHandle } from '../../src/runtime'
import { AsyncQueue } from '../../src/internal/async-queue'
import type { RuntimeEvent } from '../../src/events'

const route = { name: 'plugin-fern', url: 'http://127.0.0.1:8123/mcp', capability: 'a'.repeat(64) }
const initial = {
  cwd: '/fictional/willow',
  providerHome: '/fictional/home',
  externalMcp: {
    servers: [{ name: 'person-server', url: 'http://127.0.0.1:9234/mcp' }],
  },
  model: 'fictional-model',
}

function fixture(refresh = false, exitFactory?: (index: number) => Promise<void> | undefined) {
  let next: ManagedPluginAttachment = { revision: 'one', servers: [route] }
  const source: ManagedPluginAttachmentSource = {
    read: vi.fn(async () => next),
    close: vi.fn(async () => {}),
  }
  const opened: {
    options: unknown
    handle: SessionHandle
    send: ReturnType<typeof vi.fn>
    close: ReturnType<typeof vi.fn>
    queue: AsyncQueue<RuntimeEvent>
  }[] = []
  const make = (options: unknown) => {
    const queue = new AsyncQueue<RuntimeEvent>()
    const exit = exitFactory?.(opened.length)
    let ended = false
    const send = vi.fn(async () => {
      if (ended) throw new Error('fictional session ended')
    })
    const close = vi.fn(async () => {
      ended = true
      queue.close()
    })
    const handle = {
      ...(exitFactory ? { awaitProcessExit: () => exit } : {}),
      ref: { provider: 'codex', sessionId: 'fictional-thread', cwd: initial.cwd, rotation: 0 },
      status: () => (ended ? 'ended' : 'idle'),
      events: () => queue,
      send,
      close,
      interrupt: vi.fn(async () => {}),
      setPlanMode: vi.fn(async () => {}),
      setModel: vi.fn(async () => {}),
      setApprovalMode: vi.fn(async () => {}),
      setReasoningEffort: vi.fn(async () => {}),
      setWorkFolders: vi.fn(),
      ...(refresh ? { refreshManagedPlugins: vi.fn(async () => {}) } : {}),
    } as unknown as SessionHandle
    opened.push({ options, handle, send, close, queue })
    return Promise.resolve(handle)
  }
  const raw = {
    provider: 'codex',
    canRecreateMissingUnusedSession: true,
    start: vi.fn(make),
    resume: vi.fn(async (_ref, options) => {
      const handle = await make(options)
      options.onSessionCreated?.(handle)
      return handle
    }),
  } as unknown as AgentRuntime
  return {
    source,
    opened,
    raw,
    runtime: withManagedPluginAttachments(raw, source),
    change(value: ManagedPluginAttachment) {
      next = value
    },
  }
}

export { fixture, initial, route }
