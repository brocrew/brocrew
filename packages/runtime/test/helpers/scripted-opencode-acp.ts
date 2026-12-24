import { AsyncQueue } from '../../src/internal/async-queue'
import { StdioRequestRefused, type StdioIncoming } from '../../src/internal/stdio-transport'
import type { OpencodeLaunch } from '../../src/opencode/launch'

export type Frame = Record<string, unknown>

/** An `opencode acp` child whose answers a test scripts, with the frames OpenCode 2.4.5 writes. */
export class ScriptedAcp {
  readonly requests: { method: string; params: Frame }[] = []
  readonly notified: { method: string; params: Frame }[] = []
  readonly responses: { id: string | number; result?: unknown; error?: unknown }[] = []
  readonly pid = 4242
  launch: OpencodeLaunch | undefined
  /** The answer owed for the prompt that is out. */
  prompt: { resolve(value: unknown): void; reject(error: unknown): void } | undefined
  resumeError: unknown
  /** What the first request is refused with, as by a program that exited. */
  startError: unknown
  /** A session option the program refuses to set. */
  refusedOption: string | undefined
  /** A run with no prompt out, as the steering method finds it. */
  running = false
  private readonly queue = new AsyncQueue<StdioIncoming>()
  private readonly terminal = new AbortController()
  readonly closedSignal = this.terminal.signal
  /** The effort levels each model is offered with, by OpenCode's address of it. */
  levels: Record<string, string[]> = {}
  private readonly settings = new Map([
    ['model', 'brocrew/small-model'],
    ['mode', 'build'],
  ])

  private configOptions(): Frame {
    const values: Record<string, string[]> = {
      model: ['brocrew/small-model', 'brocrew/other-model'],
      mode: ['build', 'plan'],
    }
    const settings = new Map(this.settings)
    const levels = this.levels[settings.get('model')!]
    if (levels) {
      values['effort'] = [...levels, 'default']
      settings.set('effort', settings.get('effort') ?? 'default')
    } else settings.delete('effort')
    return {
      configOptions: [...settings].map(([id, currentValue]) => ({
        id,
        currentValue,
        options: values[id]!.map((value) => ({ value })),
      })),
    }
  }

  request(method: string, params: unknown): Promise<unknown> {
    const frame = params as Frame
    this.requests.push({ method, params: frame })
    switch (method) {
      case 'initialize':
        return this.startError === undefined ? Promise.resolve({}) : Promise.reject(this.startError)
      case 'session/new':
        return Promise.resolve({ sessionId: 'ses_1', ...this.configOptions() })
      case 'session/resume':
        if (this.resumeError !== undefined) return Promise.reject(this.resumeError)
        return Promise.resolve(this.configOptions())
      case 'session/set_config_option':
        if (frame['configId'] === this.refusedOption)
          return Promise.reject(new StdioRequestRefused(method, { message: 'no such mode' }))
        // A newly picked model starts at no level of its own.
        if (frame['configId'] === 'model') this.settings.delete('effort')
        this.settings.set(frame['configId'] as string, frame['value'] as string)
        return Promise.resolve(this.configOptions())
      case '_session/steering':
        return this.running
          ? Promise.reject(new StdioRequestRefused(method, { code: -32602, message: 'no data' }))
          : Promise.resolve({ outcome: 'promptRequired', reason: 'noRunningTurn' })
      case 'session/prompt':
        return new Promise((resolve, reject) => {
          this.prompt = { resolve, reject }
        })
      default:
        return Promise.resolve({})
    }
  }

  notify(method: string, params: unknown): void {
    this.notified.push({ method, params: params as Frame })
  }

  respond(id: string | number, result: unknown): void {
    this.responses.push({ id, result })
  }

  respondError(id: string | number, code: number, message: string): void {
    this.responses.push({ id, error: { code, message } })
  }

  incoming(): AsyncIterable<StdioIncoming> {
    return this.queue
  }

  update(update: Frame, sessionId = 'ses_1'): void {
    const params = { sessionId, update }
    this.queue.push({ kind: 'notification', method: 'session/update', params })
  }

  ask(id: number, method: string, params: Frame): void {
    this.queue.push({ kind: 'request', id, method, params: { sessionId: 'ses_1', ...params } })
  }

  die(): void {
    this.terminal.abort(new Error('opencode acp exited'))
    this.queue.close()
  }

  close(): Promise<void> {
    this.terminal.abort(new Error('closed'))
    this.queue.close()
    return Promise.resolve()
  }
}
