import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import type { SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk'
import { fileTimeOf } from '@brobot2/shared/windows-process-identity'
import { withTimeout } from '../internal/bounded'
import { whatItPrinted } from '../internal/what-it-printed'
import {
  claudeProcessGroups,
  ownClaudeProcessGroup,
  ownClaudeProcessTree,
  type ClaudeProcessGroup,
} from './process-group'

export async function finishClaudeChild(
  query: { return?: () => unknown } | null,
  child: ClaudeChildWitness | undefined,
  withinMs: number,
): Promise<void> {
  try {
    if (query?.return) await withTimeout(Promise.resolve(query.return()), withinMs)
  } catch {
    // A broken SDK receipt must not skip process cleanup.
  } finally {
    await child?.close()
  }
}

/**
 * The CLI child, spawned by us through `Options.spawnClaudeCodeProcess` so its exit and pid are
 * observable; the SDK's own stop is bounded and cannot prove the process is gone.
 */
export interface ClaudeChildWitness {
  /**
   * A second call is not refused but becomes the watched child: a throw inside the SDK's
   * initialize() would fail the launch.
   */
  readonly spawn: (options: SpawnOptions) => SpawnedProcess
  /**
   * `undefined` once the child has exited: Node keeps `ChildProcess.pid`, and a stale pid may
   * name another process.
   */
  readonly pid: number | undefined
  /**
   * Settles on the child's 'exit', or on 'error' when the spawn produced no process; never on a
   * timer. Already settled when nothing was spawned.
   */
  readonly exited: Promise<void>
  /** The CLI's exit, and that of its process group or tree when it has one. */
  readonly quiesced: Promise<void>
  close(): Promise<void>
  /** At most the newest STDERR_TAIL_BYTES characters. */
  readonly stderrTail: string
  /** It ran and has ended, unlike one that never started. */
  readonly ended: boolean
  /** The same for a person to read; undefined when it said nothing. */
  readonly printed: string | undefined
  /**
   * The error of a spawn that produced no process, or null; start and resume report it. Node
   * emits it on nextTick, so one setImmediate is enough to see it.
   */
  readonly spawnFailure: () => Promise<Error | null>
  /** The same as known by now, for whoever has already heard from the SDK that it failed. */
  readonly spawnError: Error | null
}

/**
 * How much stderr to keep: enough to carry the sentence that explains an exit, not enough for an
 * unbounded child to grow the heap.
 */
const STDERR_TAIL_BYTES = 4096

/** What actually starts the process — injectable so a test can watch one that never exits. */
export type SpawnChild = (options: SpawnOptions) => ChildProcess

/** The SDK's own stdio and windowsHide, plus a private process group, or its tree on Windows. */
export function spawnClaudeChild(options: SpawnOptions): ChildProcess {
  const { command, args, cwd, env, signal } = options
  const startedAt = fileTimeOf(Date.now())
  const child = spawn(command, args, {
    cwd,
    env,
    signal,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    detached: process.platform !== 'win32',
  })
  if (process.platform === 'win32') ownClaudeProcessTree(child, startedAt)
  else ownClaudeProcessGroup(child)
  return child
}

/**
 * Its spawn adds no throw: the SDK calls it in ProcessTransport.initialize(), where a throw
 * fails the launch.
 */
export function watchClaudeChild(
  spawnChild: SpawnChild = spawnClaudeChild,
  sessionId?: string,
): ClaudeChildWitness {
  let child: ChildProcess | null = null
  let dead = false
  let settled = false
  let markExited!: () => void
  const childExited = new Promise<void>((resolve) => {
    markExited = () => {
      if (settled) return
      settled = true
      resolve()
    }
  })
  /**
   * Shared, so repeated reads return the same promise, as SessionHandle.awaitProcessExit promises.
   */
  const nothingRunning = Promise.resolve()
  let stderrTail = ''
  let spawnFailure: Error | null = null
  let group: ClaudeProcessGroup | undefined

  return {
    spawn(options: SpawnOptions): SpawnedProcess {
      const spawned = spawnChild(options)
      child = spawned
      group = claudeProcessGroups.get(spawned)
      group?.identify(sessionId)
      // The stderr drain is load-bearing: the SDK cannot read a custom child's stderr, so without
      // this the child stops once it writes more than a pipe buffer.
      spawned.stderr?.setEncoding('utf8')
      spawned.stderr?.on('data', (chunk: string) => {
        const combined = stderrTail + chunk
        stderrTail =
          combined.length > STDERR_TAIL_BYTES ? combined.slice(-STDERR_TAIL_BYTES) : combined
      })
      // A failing stderr read must not become an unhandled stream `error`; it only loses a diagnostic.
      spawned.stderr?.on('error', () => {})
      spawned.once('exit', (code, signal) => {
        // Before `markExited`: settling runs listeners, and `pid` must already read as gone.
        dead = true
        // The SDK cannot add its stderr tail to its exit error for a child it did not spawn, so log it.
        const tail = stderrTail.trim()
        if (tail !== '' && (code === null ? signal !== null : code !== 0)) {
          console.warn(
            `claude CLI child ${spawned.pid ?? '(no pid)'} exited ` +
              `${code === null ? `on ${String(signal)}` : `with code ${String(code)}`}. stderr: ${tail}`,
          )
        }
        markExited()
      })
      spawned.on('error', (error: Error) => {
        // Only a spawn that never produced a process; a started child still delivers `'exit'`.
        if (spawned.pid !== undefined) return
        spawnFailure = error
        dead = true
        markExited()
      })
      // ChildProcess types stdio as nullable; on EMFILE/ENFILE Node assigns none, hence the `?.`
      // above.
      return spawned as unknown as SpawnedProcess
    },
    get pid(): number | undefined {
      return dead ? undefined : child?.pid
    },
    get exited(): Promise<void> {
      return child === null ? nothingRunning : childExited
    },
    get stderrTail(): string {
      return stderrTail
    },
    get ended(): boolean {
      return child !== null && dead && spawnFailure === null
    },
    get printed(): string | undefined {
      return whatItPrinted(stderrTail)
    },
    get quiesced(): Promise<void> {
      return group?.quiesced ?? (child === null ? nothingRunning : childExited)
    },
    close: async (): Promise<void> => {
      await group?.close()
    },
    get spawnError(): Error | null {
      return spawnFailure
    },
    spawnFailure: async (): Promise<Error | null> => {
      if (child === null) return null
      await new Promise<void>((resolve) => setImmediate(resolve))
      return spawnFailure
    },
  }
}
