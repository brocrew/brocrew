import { fileTimeOf } from '@brobot2/shared/windows-process-identity'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { AsyncQueue } from './async-queue'
import { WindowsChildTree } from './windows-child-tree'
import { readTable, type ReadLane, type TableReading } from './windows-tree'
import { whatItPrinted } from './what-it-printed'
import { isRecord } from '../wire-values'

/**
 * The child answered with a JSON-RPC error, as opposed to a transport that could not ask.
 * Callers read `method` and `refusal` instead of parsing the message.
 */
export class StdioRequestRefused extends Error {
  constructor(
    readonly method: string,
    /** The JSON-RPC `error` member, as received — never reshaped. */
    readonly refusal: unknown,
  ) {
    super(JSON.stringify(refusal))
    // No `name` of its own: `String(error)` of a refused request goes into event data and should
    // read `Error: …`.
  }
}

/**
 * Terminal error when the child exits, told apart by type from a failed spawn and from our own
 * close. No `name`, for the same reason as StdioRequestRefused.
 */
export class StdioExited extends Error {
  constructor(
    message: string,
    /** What it printed, for a person to read ({@link whatItPrinted}). */
    readonly printed?: string,
  ) {
    super(message)
  }
}

export type StdioIncoming =
  | { kind: 'notification'; method: string; params: unknown }
  | { kind: 'request'; id: string | number; method: string; params: unknown }

/** Behind an interface so tests can drive the runtime with a fake transport and no live process. */
export interface StdioTransport {
  request(method: string, params: unknown): Promise<unknown>
  /** The size in bytes of the last answer to `method`, when this transport counts it. */
  responseBytes?(method: string): number | undefined
  notify(method: string, params: unknown): void
  respond(id: string | number, result: unknown): void
  respondError(id: string | number, code: number, message: string): void
  /** In order. Single consumer. */
  incoming(): AsyncIterable<StdioIncoming>
  /** Aborts at the terminal transition, before pending requests are rejected. */
  readonly closedSignal?: AbortSignal
  close(): void | Promise<void>
  /**
   * The provider process this transport owns, or undefined. An accessor so the PID shown is this
   * session's; a pgrep could match another app-server.
   */
  readonly pid?: number | undefined
  /**
   * Settles when the spawned process exits, or when the spawn failed. Says nothing about its
   * descendants (see quiesced). When absent, the transport cannot say; that is not an exit.
   */
  readonly exited?: Promise<void>
  /**
   * Settles once the process has exited and its group (POSIX) or tree (Windows) is seen empty.
   * On Windows it can also settle after table reads keep failing and every remembered PID is gone.
   */
  readonly quiesced?: Promise<void>
}

export interface SpawnStdioOptions {
  /** What the errors and warnings call the child. */
  name: string
  /** Write the `jsonrpc` member, which Codex omits and a standard JSON-RPC peer expects. */
  jsonrpc?: boolean
  /** Required, and it replaces the inherited environment: to inherit, write `env: process.env`. */
  env: NodeJS.ProcessEnv
  cwd?: string
  /** Most stderr kept, by string length, not bytes. */
  stderrTailBytes?: number
  /** Grace after stdin ends; on POSIX, before SIGTERM. */
  exitGraceMs?: number
  /** Grace after SIGTERM and SIGKILL; Windows uses it too. */
  killGraceMs?: number
  /**
   * On Windows, the budget for the whole stop; the default stays inside the host's 5 s close wait.
   */
  stopBudgetMs?: number
  /** On Windows, one reading of the process table, within `ms` unless that is null; Windows' own by default. */
  processTable?: (ms: number | null, lane?: ReadLane) => Promise<TableReading | null>
}

const DEFAULTS = {
  stderrTailBytes: 16 * 1024,
  exitGraceMs: 2000,
  killGraceMs: 2000,
  stopBudgetMs: 4500,
}

/** On Windows a console program has no stop signal, so stdin ending is the whole graceful stop. */
export function gracefulStopMs(
  platform: NodeJS.Platform,
  graces: { readonly exitGraceMs: number; readonly killGraceMs: number },
): number {
  return platform === 'win32' ? graces.exitGraceMs + graces.killGraceMs : graces.exitGraceMs
}

/** No event reports a process group emptying, so it is polled with kill(-pid, 0). */
const GROUP_POLL_MS = 20

/**
 * Spawns a provider's server and frames JSON lines over stdio. stderr is drained continuously
 * so a chatty child cannot fill the pipe and stall stdout.
 */
export class SpawnStdioTransport implements StdioTransport {
  private readonly child: ChildProcessWithoutNullStreams

  /**
   * Node keeps child.pid after exit, and `killed` only means a signal was sent, so deadness is
   * tracked.
   */
  get pid(): number | undefined {
    return this.dead ? undefined : this.child.pid
  }
  private dead = false
  private readonly queue = new AsyncQueue<StdioIncoming>()
  private readonly pending = new Map<
    number,
    { method: string; resolve: (value: unknown) => void; reject: (error: Error) => void }
  >()
  private nextId = 1
  private readonly answerBytes = new Map<string, number>()
  private buffer = ''
  protected stderrTail = ''
  private readonly terminal = new AbortController()
  readonly closedSignal = this.terminal.signal
  private closing: Promise<void> | null = null
  private reaping: Promise<void> | null = null
  private readonly windowsTree: WindowsChildTree | undefined
  readonly exited: Promise<void>
  readonly quiesced: Promise<void>
  private markQuiesced!: () => void
  private markExited!: () => void
  private readonly opts: Required<Omit<SpawnStdioOptions, 'cwd' | 'env' | 'name' | 'jsonrpc'>>
  protected readonly name: string
  private readonly envelope: Record<string, unknown>

  constructor(command: string, args: string[], options: SpawnStdioOptions) {
    this.opts = {
      stderrTailBytes: options.stderrTailBytes ?? DEFAULTS.stderrTailBytes,
      exitGraceMs: options.exitGraceMs ?? DEFAULTS.exitGraceMs,
      killGraceMs: options.killGraceMs ?? DEFAULTS.killGraceMs,
      stopBudgetMs: options.stopBudgetMs ?? DEFAULTS.stopBudgetMs,
      processTable: options.processTable ?? readTable,
    }
    this.name = options.name
    this.envelope = options.jsonrpc === true ? { jsonrpc: '2.0' } : {}
    const groupQuiet = new Promise<void>((resolve) => {
      this.markQuiesced = resolve
    })
    this.exited = new Promise<void>((resolve) => {
      this.markExited = resolve
    })
    this.quiesced = Promise.all([this.exited, groupQuiet]).then(() => undefined)
    const startedAt = fileTimeOf(Date.now())
    // `detached` makes the child lead its own process group, so teardown can signal descendants.
    this.child = spawn(command, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      cwd: options.cwd,
      // Not on Windows: a detached child gets no console there, and WindowsChildTree ends the tree.
      detached: process.platform !== 'win32',
      env: options.env,
      windowsHide: true,
    })
    if (process.platform === 'win32')
      this.windowsTree = new WindowsChildTree(this.name, this.child, startedAt, {
        ...this.opts,
        graceMs: gracefulStopMs('win32', this.opts),
      })
    // Listen before touching streams: on EMFILE/ENFILE, spawn returns without stdio and emits
    // 'error' a tick later, which would otherwise be uncaught.
    this.child.on('exit', () => this.onExit())
    this.child.on('error', (error) => this.onSpawnError(error))
    // Widened type: on that failure Node leaves the streams unassigned.
    this.streamless = (this.child as { stdout?: unknown }).stdout === undefined
    if (this.streamless) return
    this.child.stdout.setEncoding('utf8')
    this.child.stderr.setEncoding('utf8')
    this.child.stdout.on('data', (chunk: string) => this.onStdout(chunk))
    this.stdoutDone = new Promise((done) => this.child.stdout.once('close', done))
    this.child.stderr.on('data', (chunk: string) => this.onStderr(chunk))
    // Swallow EPIPE etc. on stdin so a broken pipe can't crash the process; the
    // terminal transition + `write` guard are the real failure signal.
    this.child.stdin.on('error', () => {})
  }

  private readonly streamless: boolean
  private stdoutDone: Promise<void> = Promise.resolve()

  private onStdout(chunk: string): void {
    this.buffer += chunk
    let newline: number
    while ((newline = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, newline).trim()
      this.buffer = this.buffer.slice(newline + 1)
      if (line) this.handleLine(line)
    }
  }

  private handleLine(line: string): void {
    let message: unknown
    try {
      message = JSON.parse(line)
    } catch {
      return // non-JSON log line on stdout — ignore
    }
    if (!isRecord(message)) return
    const hasId = 'id' in message && message['id'] != null
    const hasMethod = typeof message['method'] === 'string'

    if (hasId && hasMethod) {
      this.queue.push({
        kind: 'request',
        id: message['id'] as string | number,
        method: message['method'] as string,
        params: message['params'],
      })
    } else if (hasMethod) {
      this.notified(message['method'] as string)
      this.queue.push({
        kind: 'notification',
        method: message['method'] as string,
        params: message['params'],
      })
    } else if (hasId) {
      const id = message['id']
      const waiter = typeof id === 'number' ? this.pending.get(id) : undefined
      if (waiter && typeof id === 'number') {
        this.pending.delete(id)
        this.answerBytes.set(waiter.method, Buffer.byteLength(line, 'utf8'))
        if (message['error'] != null) {
          waiter.reject(new StdioRequestRefused(waiter.method, message['error']))
        } else waiter.resolve(message['result'])
      }
    }
  }

  /** Told each notification as it arrives, for a provider that reads something into its name. */
  protected notified(method: string): void {
    void method
  }

  /** On Windows, looks at what runs below the server now ({@link WindowsChildTree.look}). */
  protected lookAtTheTree(): void {
    if (!this.dead) this.windowsTree?.look()
  }

  private onStderr(chunk: string): void {
    const combined = this.stderrTail + chunk
    this.stderrTail =
      combined.length > this.opts.stderrTailBytes
        ? combined.slice(-this.opts.stderrTailBytes)
        : combined
  }

  private onSpawnError(error: Error): void {
    this.dead = true // there is no process to name
    this.markExited() // no process ever ran
    // The errno error is the cause: callers walk the cause chain, not the message text.
    this.terminate(
      new Error(`${this.name} failed to spawn: ${error.message}${this.stderrSuffix()}`, {
        cause: error,
      }),
    )
  }

  private onExit(): void {
    // Before markExited and terminate: their listeners may read pid, which must already be
    // undefined.
    this.dead = true
    this.markExited()
    void this.reapGroup()
    void this.stdoutDone.then(() =>
      this.terminate(new StdioExited(this.exitMessage(), whatItPrinted(this.stderrTail))),
    )
  }

  /** What a person reads when the child exits by itself: the stderr tail, unless a provider knows better. */
  protected exitMessage(): string {
    return `${this.name} exited${this.stderrSuffix()}`
  }

  /** What a request still out is rejected with when this app closes the transport. */
  protected closedMessage(): string {
    return `${this.name} transport closed`
  }

  /** Idempotent; spawn errors, exits and close() all end here. */
  private terminate(error: Error): void {
    if (this.closedSignal.aborted) return
    this.terminal.abort(error)
    for (const waiter of this.pending.values()) waiter.reject(error)
    this.pending.clear()
    this.queue.close()
    // close() awaits this; the exit and spawn-error paths let it run in the background.
    void this.reapGroup()
  }

  protected stderrSuffix(): string {
    const tail = whatItPrinted(this.stderrTail)
    return tail === undefined ? '' : ` (stderr tail: ${tail.slice(-500)})`
  }

  request(method: string, params: unknown): Promise<unknown> {
    if (this.closedSignal.aborted) return Promise.reject(this.closedSignal.reason)
    const id = this.nextId++
    return new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { method, resolve, reject })
      try {
        this.write({ id, method, params })
      } catch (error) {
        this.pending.delete(id)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  responseBytes(method: string): number | undefined {
    return this.answerBytes.get(method)
  }

  notify(method: string, params: unknown): void {
    this.write({ method, params })
  }

  respond(id: string | number, result: unknown): void {
    this.write({ id, result })
  }

  respondError(id: string | number, code: number, message: string): void {
    this.write({ id, error: { code, message } })
  }

  private write(object: Record<string, unknown>): void {
    this.closedSignal.throwIfAborted()
    // No streams: the queued spawn 'error' rejects pending requests with the errno.
    if (this.streamless) return
    this.child.stdin.write(`${JSON.stringify({ ...this.envelope, ...object })}\n`)
  }

  incoming(): AsyncIterable<StdioIncoming> {
    return this.queue
  }

  close(): Promise<void> {
    return (this.closing ??= this.doClose())
  }

  private async doClose(): Promise<void> {
    // Terminal first, so callers are released before the bounded teardown.
    this.terminate(new Error(this.closedMessage()))
    await this.reapGroup()
  }

  private reapGroup(): Promise<void> {
    return (this.reaping ??= this.doReapGroup().then((quiet) => {
      if (quiet) this.markQuiesced()
      else if (this.windowsTree) void this.windowsTree.observeItsEnd().then(this.markQuiesced)
      else void this.observeGroupExit()
    }))
  }

  /**
   * The first grace waits for the leader, since only it gets stdin EOF; later graces wait for the
   * group.
   */
  private async doReapGroup(): Promise<boolean> {
    // End stdin so a cooperative leader can exit.
    try {
      this.child.stdin.end()
    } catch {
      // stdin may be missing.
    }
    if (this.windowsTree) return this.windowsTree.end()
    // A descendant can outlive the leader, so the group is signalled even after the leader exits.
    await this.awaitExit(gracefulStopMs(process.platform, this.opts))
    this.killGroup('SIGTERM')
    if (await this.awaitGroupQuiet(this.opts.killGraceMs)) return true
    // Not sent to a group just seen empty: its pid may be reused.
    this.killGroup('SIGKILL')
    // Bounded even here, so an unreapable child cannot hang teardown; warn when giving up.
    if (await this.awaitGroupQuiet(this.opts.killGraceMs)) return true
    console.warn(
      `${this.name} group ${this.child.pid ?? '(no pid)'} still had a member ` +
        `${this.opts.killGraceMs}ms after SIGKILL — a descendant it spawned may still be running`,
    )
    return false
  }

  private async observeGroupExit(): Promise<void> {
    while (!this.groupIsQuiet()) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 1000)
        timer.unref?.()
      })
    }
    this.markQuiesced()
  }

  /**
   * ESRCH means no member is left. EPERM is not quiet: the group may belong to someone else after
   * pid reuse. A descendant that called setsid is not seen.
   */
  private groupIsQuiet(): boolean {
    const pid = this.child.pid
    if (pid === undefined) return true // nothing was ever spawned, so nothing is in a group
    try {
      process.kill(-pid, 0)
      return false
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ESRCH'
    }
  }

  /** The timer is unref'd so a background reap never holds a quit open. */
  private async awaitGroupQuiet(ms: number): Promise<boolean> {
    const deadline = Date.now() + ms
    for (;;) {
      if (this.groupIsQuiet()) return true
      if (Date.now() >= deadline) return false
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, GROUP_POLL_MS)
        if (typeof timer.unref === 'function') timer.unref()
      })
    }
  }

  private awaitExit(ms: number): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout>
    const timed = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), ms)
      if (typeof timer.unref === 'function') timer.unref()
    })
    return Promise.race([this.exited.then(() => true), timed]).finally(() => clearTimeout(timer))
  }

  /** Signals the group the detached spawn leads; the fallback reaches only the leader. */
  private killGroup(signal: NodeJS.Signals): void {
    const pid = this.child.pid
    if (pid === undefined) return
    try {
      process.kill(-pid, signal)
    } catch {
      try {
        this.child.kill(signal)
      } catch {
        // already dead
      }
    }
  }
}
