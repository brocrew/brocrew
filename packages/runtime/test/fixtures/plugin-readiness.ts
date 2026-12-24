import { afterEach, beforeEach, vi } from 'vitest'
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CodexIncoming, CodexTransport } from '../../src/codex/codex-transport'
import { AsyncQueue } from '../../src/internal/async-queue'
import { CODEX_PROTOCOL_VERSION } from '../../src/codex/protocol-version'
import type { SessionHandle } from '../../src/index'
import { threadStartResponse, turnStartResponse, completedTurn } from './codex-protocol'

export const route = {
  name: 'plugin-fern',
  url: 'http://127.0.0.1:8123/mcp',
  capability: 'a'.repeat(64),
}
export function readinessHomes(markCleanup?: (stage: string) => void) {
  const folders: string[] = []
  const handles: SessionHandle[] = []
  beforeEach(() => vi.useFakeTimers())
  afterEach(async () => {
    markCleanup?.('cleanup: close handles')
    for (const handle of handles.splice(0)) await handle.close()
    markCleanup?.('cleanup: handles closed')
    vi.useRealTimers()
    markCleanup?.('cleanup: remove homes')
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
    markCleanup?.('cleanup: homes removed')
  })
  function home() {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'fictional-plugin-readiness-')))
    folders.push(root)
    const providerHome = join(root, 'home')
    mkdirSync(providerHome)
    return { providerHome, cwd: root }
  }
  return { home, handles }
}
export function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((ready) => {
    resolve = ready
  })
  return { promise, resolve }
}
export const ready = (name = route.name) => ({
  data: [{ name, runtimeStatus: 'connected', toolsError: null, tools: { echo: {} } }],
})
export const tick = () => vi.advanceTimersByTimeAsync(0)

/** Like Codex, one open app-server per home may write a thread: its writer until it closes. */
const writers = new Map<string, Wire>()

export class Wire implements CodexTransport {
  readonly queue = new AsyncQueue<CodexIncoming>()
  private readonly terminal = new AbortController()
  readonly closedSignal = this.terminal.signal
  readonly requests: { method: string; params: unknown }[] = []
  readonly catalogsAtTurns: string[][] = []
  catalog: string[] = []
  discovery: (params: unknown) => Promise<unknown> = async () => ready()
  constructor(readonly location: { providerHome: string; cwd: string }) {}
  async request(method: string, params: unknown): Promise<unknown> {
    this.requests.push({ method, params })
    if (method === 'initialize')
      return {
        userAgent: `fictional/${CODEX_PROTOCOL_VERSION}`,
        codexHome: this.location.providerHome,
      }
    if (method === 'getAuthStatus') return { authMethod: 'apikey', requiresOpenaiAuth: true }
    if (method === 'account/read') return { account: { type: 'apiKey' } }
    if (method === 'thread/start' || method === 'thread/resume') {
      const thread = `${this.location.providerHome}:fictional-thread`
      const writer = writers.get(thread)
      if (writer !== undefined && writer !== this && !writer.closedSignal.aborted)
        throw new Error(
          JSON.stringify({
            code: -32600,
            message: 'thread fictional-thread already has an active writer',
          }),
        )
      writers.set(thread, this)
      return threadStartResponse('fictional-thread', this.location.cwd)
    }
    if (method === 'mcpServerStatus/list') return this.discovery(params)
    if (method === 'turn/start') {
      this.catalogsAtTurns.push([...this.catalog])
      return turnStartResponse(`fictional-turn-${this.catalogsAtTurns.length}`)
    }
    return {}
  }
  notify(): void {}
  respond(): void {}
  respondError(): void {}
  incoming(): AsyncIterable<CodexIncoming> {
    return this.queue
  }
  close(): void {
    this.end(new Error('fictional transport closed'))
  }
  /** Its program ends by itself, with this. */
  end(error: Error): void {
    this.terminal.abort(error)
    this.queue.close()
  }
  /** Codex reports one of its calls to a tool of the app's as completed. */
  toolCallCompleted(id: string, tool: string, given: unknown, result: unknown) {
    this.queue.push({
      kind: 'notification',
      method: 'item/completed',
      params: {
        threadId: 'fictional-thread',
        turnId: `fictional-turn-${this.catalogsAtTurns.length}`,
        item: {
          id,
          type: 'mcpToolCall',
          server: 'brobot',
          tool,
          arguments: given,
          status: 'completed',
          durationMs: 1,
          result,
          error: null,
        },
      },
    })
  }
  finish() {
    this.queue.push({
      kind: 'notification',
      method: 'turn/completed',
      params: {
        threadId: 'fictional-thread',
        turn: completedTurn(`fictional-turn-${this.catalogsAtTurns.length}`),
      },
    })
  }
}
