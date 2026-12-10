import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { AsyncQueue } from '../internal/async-queue'
import { buildChildEnv } from '../internal/child-env'
import {
  endTree,
  fileTimeOf,
  finishesWithin,
  isRunning,
  OBSERVER_READ_LIMIT_MS,
  readTable,
  startEnder,
  treeOf,
  type KnownRow,
  type ReadLane,
  type TableReading,
  type TableRow,
} from './windows-tree'
import { isRecord } from '../wire-values'

/**
 * The app-server answered with a JSON-RPC error, as opposed to a transport that could not ask.
 * Callers read `method` and `refusal` instead of parsing the message.
 */
export class CodexRequestRefused extends Error {
  constructor(
    /** The client→server request the app-server refused, e.g. `thread/resume`. */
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
 * close. No `name`, for the same reason as CodexRequestRefused.
 */
export class CodexExited extends Error {}

/** A message the app-server initiates (notification) or asks us to answer (request). */
export type CodexIncoming =
  | { kind: 'notification'; method: string; params: unknown }
  | { kind: 'request'; id: string | number; method: string; params: unknown }

/** Behind an interface so tests can drive the runtime with a fake transport and no live process. */
export interface CodexTransport {
  /** Send a client→server request and await its response (matched by id). */
  request(method: string, params: unknown): Promise<unknown>
  /** The size in bytes of the last answer to `method`, when this transport counts it. */
  responseBytes?(method: string): number | undefined
  /** Send a client→server notification (no response). */
  notify(method: string, params: unknown): void
  /** Answer a server→client request. */
  respond(id: string | number, result: unknown): void
  /** Answer a server→client request with a JSON-RPC error (protocol-safe reject). */
  respondError(id: string | number, code: number, message: string): void
  /** Notifications + server-initiated requests, in order. Single consumer. */
  incoming(): AsyncIterable<CodexIncoming>
  /** Aborts at the terminal transition, before pending requests are rejected. */
  readonly closedSignal?: AbortSignal
  /** Shut the transport (kills the child process tree for the spawn transport). */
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

/** What {@link SpawnCodexTransport} needs to spawn; the tuning fields keep tests fast. */
export interface SpawnCodexOptions {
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

/** How long table reads must keep failing before quiesced may settle on PID probes. */
const WINDOWS_TABLE_FAILURE_RELEASE_MS = 120_000

/** Remembered cap; past it, PID-probe release turns off. */
const KNOWN_MOST = 4096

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
 * Spawns `codex app-server` and frames JSON lines over stdio. stderr is drained continuously
 * so a chatty child cannot fill the pipe and stall stdout.
 */
export class SpawnCodexTransport implements CodexTransport {
  private readonly child: ChildProcessWithoutNullStreams

  /**
   * Node keeps child.pid after exit, and `killed` only means a signal was sent, so deadness is
   * tracked.
   */
  get pid(): number | undefined {
    return this.dead ? undefined : this.child.pid
  }
  private dead = false
  /** As FILETIMEs, so the Windows tree is matched by creation time. */
  private readonly startedAt = fileTimeOf(Date.now())
  private endedAt: bigint | null = null
  /**
   * Windows tree processes earlier readings found, kept after they exit so their children are
   * found.
   */
  private readonly known = new Map<string, KnownRow>()
  /** The reading taken while the app-server runs, and whether another is owed when it is done. */
  private sampling: Promise<void> | null = null
  private sampleOwed = false
  private readonly queue = new AsyncQueue<CodexIncoming>()
  private readonly pending = new Map<
    number,
    { method: string; resolve: (value: unknown) => void; reject: (error: Error) => void }
  >()
  private nextId = 1
  private readonly answerBytes = new Map<string, number>()
  private buffer = ''
  private stderrTail = ''
  private readonly terminal = new AbortController()
  readonly closedSignal = this.terminal.signal
  /** Single-flight guard so repeated/concurrent close() share one teardown. */
  private closing: Promise<void> | null = null
  /** Single-flight teardown shared by every terminal transition and close(). */
  private reaping: Promise<void> | null = null
  private windowsStopReading: Promise<void> | null = null
  private knownHistoryComplete = true
  readonly exited: Promise<void>
  readonly quiesced: Promise<void>
  private markQuiesced!: () => void
  private markExited!: () => void
  private readonly opts: Required<Omit<SpawnCodexOptions, 'cwd' | 'env'>>
  /** Taken from our own env; parsing stderr would cut a path with spaces. */
  private readonly sqliteHome: string

  constructor(command: string, args: string[], options: SpawnCodexOptions) {
    this.opts = {
      stderrTailBytes: options.stderrTailBytes ?? DEFAULTS.stderrTailBytes,
      exitGraceMs: options.exitGraceMs ?? DEFAULTS.exitGraceMs,
      killGraceMs: options.killGraceMs ?? DEFAULTS.killGraceMs,
      stopBudgetMs: options.stopBudgetMs ?? DEFAULTS.stopBudgetMs,
      processTable: options.processTable ?? readTable,
    }
    this.sqliteHome = options.env['CODEX_SQLITE_HOME'] ?? options.env['CODEX_HOME'] ?? ''
    const groupQuiet = new Promise<void>((resolve) => {
      this.markQuiesced = resolve
    })
    this.exited = new Promise<void>((resolve) => {
      this.markExited = resolve
    })
    this.quiesced = Promise.all([this.exited, groupQuiet]).then(() => undefined)
    // `detached` makes the child lead its own process group, so teardown can signal descendants.
    this.child = spawn(command, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      cwd: options.cwd,
      // Not on Windows: a detached child gets no console there, and reapWindowsTree ends the tree.
      detached: process.platform !== 'win32',
      env: options.env,
      windowsHide: true,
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
      if (message['method'] === 'item/started') this.lookAtTheTree()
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
          waiter.reject(new CodexRequestRefused(waiter.method, message['error']))
        } else waiter.resolve(message['result'])
      }
    }
  }

  /**
   * On Windows, reads the process table after item/started (one read at a time) and remembers the
   * tree, so a program a short-lived launcher left running can be ended. A launcher no reading saw
   * leaves it unfound.
   */
  private lookAtTheTree(): void {
    if (process.platform !== 'win32' || this.dead || this.child.pid === undefined) return
    if (this.sampling !== null) {
      this.sampleOwed = true
      return
    }
    const pid = this.child.pid
    this.sampling = (async () => {
      do {
        this.sampleOwed = false
        const reading = await this.opts.processTable(null)
        if (reading !== null) {
          const leader = { pid, startedAt: this.startedAt, endedAt: this.endedAt }
          this.remember(treeOf(reading.rows, leader, [...this.known.values()]), reading.at)
        }
      } while (this.sampleOwed && !this.dead)
    })()
      .catch(() => {})
      .finally(() => {
        this.sampling = null
      })
  }

  private remember(rows: readonly TableRow[], at: bigint): void {
    for (const row of rows) {
      const key = `${String(row.pid)}:${String(row.created)}`
      if (!this.known.has(key) && this.known.size >= KNOWN_MOST) {
        const oldest = this.known.keys().next().value
        if (oldest !== undefined) {
          this.knownHistoryComplete = false
          this.known.delete(oldest)
        }
      }
      this.known.set(key, { ...row, seenAt: at })
    }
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
      new Error(`codex app-server failed to spawn: ${error.message}${this.stderrSuffix()}`, {
        cause: error,
      }),
    )
  }

  private onExit(): void {
    // Before markExited and terminate: their listeners may read pid, which must already be
    // undefined.
    this.dead = true
    this.endedAt = fileTimeOf(Date.now())
    this.markExited()
    void this.reapGroup()
    void this.stdoutDone.then(() => this.terminate(new CodexExited(this.exitMessage())))
  }

  /**
   * The sqlite startup failure is the one stderr this rewords; any other exit forwards the stderr
   * tail.
   */
  private exitMessage(): string {
    if (!/failed to initialize sqlite state runtime/i.test(this.stderrTail)) {
      return `codex app-server exited${this.stderrSuffix()}`
    }
    const where = this.sqliteHome ? ` in ${this.sqliteHome}` : ''
    return (
      `Codex could not open its own database${where}, so it stopped before it started. ` +
      `Something else was most likely using it at that moment — try again.`
    )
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

  private stderrSuffix(): string {
    const tail = this.stderrTail.trim()
    return tail ? ` (stderr tail: ${tail.slice(-500)})` : ''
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
    this.child.stdin.write(`${JSON.stringify(object)}\n`)
  }

  incoming(): AsyncIterable<CodexIncoming> {
    return this.queue
  }

  close(): Promise<void> {
    return (this.closing ??= this.doClose())
  }

  private async doClose(): Promise<void> {
    // Terminal first, so callers are released before the bounded teardown.
    this.terminate(new Error('codex transport closed'))
    await this.reapGroup()
  }

  private reapGroup(): Promise<void> {
    return (this.reaping ??= this.doReapGroup().then((quiet) => {
      if (quiet) this.markQuiesced()
      else if (process.platform === 'win32') void this.observeWindowsTreeExit()
      else void this.observeGroupExit()
    }))
  }

  /** Observe late cleanup without extending close or sending any more termination requests. */
  private async observeWindowsTreeExit(): Promise<void> {
    const pid = this.child.pid
    if (pid === undefined) return
    let pauseMs = 1000
    let failedSince: number | null = null
    for (;;) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, pauseMs)
        timer.unref?.()
      })
      let unavailable = true
      try {
        // A live sampling read may still be finishing; never overlap it with another table read.
        // The sample has no limit of its own, so a wedged one is waited for only as long as a read.
        if (!(await finishesWithin(this.sampling, OBSERVER_READ_LIMIT_MS)))
          throw new Error('the background process-table read has not finished')
        await this.windowsStopReading
        const endedAt = this.endedAt
        if (endedAt !== null) {
          const reading = await this.opts.processTable(OBSERVER_READ_LIMIT_MS, 'late')
          if (reading !== null && reading.at >= endedAt) {
            unavailable = false
            const known = [...this.known.values()]
            const identities = new Set([pid, ...known.map((row) => row.pid)])
            const unknown = reading.rows.some(
              (row) => row.created <= 0n && (identities.has(row.pid) || identities.has(row.ppid)),
            )
            const tree = treeOf(reading.rows, { pid, startedAt: this.startedAt, endedAt }, known)
            this.remember(tree, reading.at)
            if (!unknown && tree.length === 0) {
              this.markQuiesced()
              return
            }
          }
        }
      } catch {
        // Retry failed queries; they do not establish which descendants remain.
      }
      if (!unavailable) failedSince = null
      else if (this.endedAt !== null) {
        failedSince ??= performance.now()
        if (
          performance.now() - failedSince >= WINDOWS_TABLE_FAILURE_RELEASE_MS &&
          this.rememberedWindowsPidsAreGone(pid)
        ) {
          console.warn(
            `codex app-server ${String(pid)}: releasing the transcript after persistent process-table ` +
              'failures; the leader exited and all remembered PIDs are gone, but unobserved ' +
              'descendants may still be running and writing the transcript',
          )
          this.markQuiesced()
          return
        }
      }
      pauseMs = Math.min(pauseMs * 2, 30_000)
    }
  }

  /** Number-only probes can hold a reused PID, but never signal or adopt it. */
  private rememberedWindowsPidsAreGone(leader: number): boolean {
    if (!this.knownHistoryComplete) return false
    for (const pid of new Set([leader, ...[...this.known.values()].map((row) => row.pid)])) {
      try {
        process.kill(pid, 0)
        return false
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return false
      }
    }
    return true
  }

  /**
   * The first grace waits for the leader, since only it gets stdin EOF; later graces wait for the
   * group.
   */
  private async doReapGroup(): Promise<boolean> {
    // End stdin so a cooperative leader can exit; ignore if it's already gone.
    try {
      this.child.stdin.end()
    } catch {
      // stdin may be missing.
    }
    if (process.platform === 'win32') return this.reapWindowsTree()
    // A descendant can outlive the leader, so the group is signalled even after the leader exits.
    await this.awaitExit(gracefulStopMs(process.platform, this.opts))
    this.killGroup('SIGTERM')
    if (await this.awaitGroupQuiet(this.opts.killGraceMs)) return true
    // Not sent to a group just seen empty: its pid may be reused.
    this.killGroup('SIGKILL')
    // Bounded even here, so an unreapable child cannot hang teardown; warn when giving up.
    if (await this.awaitGroupQuiet(this.opts.killGraceMs)) return true
    console.warn(
      `codex app-server group ${this.child.pid ?? '(no pid)'} still had a member ` +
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
   * Windows has no process group: endTree tries to end the tree by number and creation time
   * within the budget, and may return with processes still alive.
   */
  private async reapWindowsTree(): Promise<boolean> {
    const pid = this.child.pid
    if (pid === undefined) return true // nothing was ever spawned, so nothing is running
    return endTree({
      leader: { pid, startedAt: this.startedAt },
      leaderEndedAt: () => this.endedAt,
      awaitLeader: (ms) => this.awaitExit(ms),
      endLeader: () => {
        this.child.kill()
      },
      known: () => [...this.known.values()],
      remember: (rows, at) => this.remember(rows, at),
      read: (ms) => {
        const reading = this.opts.processTable(ms)
        this.windowsStopReading = reading.then(
          () => undefined,
          () => undefined,
        )
        return reading
      },
      startEnder,
      isRunning,
      now: () => Date.now(),
      sleep: (ms) =>
        new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, ms)
          if (typeof timer.unref === 'function') timer.unref()
        }),
      graceMs: gracefulStopMs('win32', this.opts),
      killGraceMs: this.opts.killGraceMs,
      budgetMs: this.opts.stopBudgetMs,
      warn: (line) => console.warn(line),
    })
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
      // Checked before any timer, so an already-empty group costs nothing.
      if (this.groupIsQuiet()) return true
      if (Date.now() >= deadline) return false
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, GROUP_POLL_MS)
        if (typeof timer.unref === 'function') timer.unref()
      })
    }
  }

  /** Resolve true if the child exits within `ms`, false on timeout. */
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

export interface CodexLaunchContext {
  /** Working directory for the session (also the app-server child's cwd). */
  cwd: string
  /** Set as CODEX_HOME and CODEX_SQLITE_HOME. */
  providerHome: string
  apiKeyBound?: boolean
}

/** A zero-arg test factory stays assignable. */
export type TransportFactory = (context: CodexLaunchContext) => CodexTransport

/** API-key launches use Codex's ephemeral credential store. */
export function codexAppServerArgs(apiKeyBound = false): string[] {
  return apiKeyBound
    ? ['-c', 'cli_auth_credentials_store="ephemeral"', 'app-server']
    : ['app-server']
}

/** The desktop app passes an absolute path: a Finder launch has a minimal PATH without codex. */
export function createSpawnTransportFactory(command = 'codex'): TransportFactory {
  return (context: CodexLaunchContext): CodexTransport => {
    return new SpawnCodexTransport(command, codexAppServerArgs(context.apiKeyBound), {
      cwd: context.cwd,
      env: buildChildEnv({
        CODEX_HOME: context.providerHome,
        CODEX_SQLITE_HOME: context.providerHome,
      }),
    })
  }
}
