import type { ChildProcess } from 'node:child_process'
import { fileTimeOf } from '@brobot2/shared/windows-process-identity'
import {
  endTree,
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

/** How long table reads must keep failing before a tree counts as gone by PID probes. */
const TABLE_FAILURE_RELEASE_MS = 120_000

/** Remembered cap; past it, PID-probe release turns off. */
const KNOWN_MOST = 4096

export interface WindowsChildTreeOptions {
  /** What the leader has to exit on its own: a console program has no stop signal. */
  readonly graceMs: number
  readonly killGraceMs: number
  /** The budget for the whole stop, inside the host's 5 s close wait. */
  readonly stopBudgetMs: number
  /** One reading of the process table, within `ms` unless that is null; Windows' own by default. */
  readonly processTable?: (ms: number | null, lane?: ReadLane) => Promise<TableReading | null>
}

/** A provider's program on Windows, which has no process groups, with everything it started. */
export class WindowsChildTree {
  /**
   * Processes earlier readings found, kept after they exit so their children are found.
   */
  private readonly known = new Map<string, KnownRow>()
  private knownHistoryComplete = true
  private endedAt: bigint | null = null
  private readonly exited: Promise<void>
  /** The reading taken while the program runs, and whether another is owed when it is done. */
  private sampling: Promise<void> | null = null
  private sampleOwed = false
  private stopReading: Promise<void> | null = null
  private readonly processTable: NonNullable<WindowsChildTreeOptions['processTable']>

  /** `startedAt` is a FILETIME read just before the spawn: the tree is matched by creation time. */
  constructor(
    private readonly name: string,
    private readonly child: Pick<ChildProcess, 'pid' | 'once' | 'kill'>,
    private readonly startedAt: bigint,
    private readonly opts: WindowsChildTreeOptions,
  ) {
    this.processTable = opts.processTable ?? readTable
    this.exited = new Promise<void>((resolve) => {
      child.once('exit', () => {
        this.endedAt = fileTimeOf(Date.now())
        resolve()
      })
    })
  }

  /**
   * Reads the process table (one read at a time) and remembers the tree, so a program a
   * short-lived launcher left running can be ended. A launcher no reading saw leaves it unfound.
   */
  look(): void {
    const pid = this.child.pid
    if (pid === undefined || this.endedAt !== null) return
    if (this.sampling !== null) {
      this.sampleOwed = true
      return
    }
    this.sampling = (async () => {
      do {
        this.sampleOwed = false
        const reading = await this.processTable(null)
        if (reading !== null) {
          const leader = { pid, startedAt: this.startedAt, endedAt: this.endedAt }
          this.remember(treeOf(reading.rows, leader, [...this.known.values()]), reading.at)
        }
      } while (this.sampleOwed && this.endedAt === null)
    })()
      .catch(() => {})
      .finally(() => {
        this.sampling = null
      })
  }

  /**
   * Tries to end the tree by number and creation time within the budget, and says whether all of
   * it is gone. It may return with processes still alive.
   */
  async end(budgetMs = this.opts.stopBudgetMs): Promise<boolean> {
    const pid = this.child.pid
    if (pid === undefined) return true // nothing was ever spawned, so nothing is running
    return endTree({
      name: this.name,
      leader: { pid, startedAt: this.startedAt },
      leaderEndedAt: () => this.endedAt,
      awaitLeader: (ms) => this.awaitExit(ms),
      endLeader: () => {
        this.child.kill()
      },
      known: () => [...this.known.values()],
      remember: (rows, at) => this.remember(rows, at),
      read: (ms) => {
        const reading = this.processTable(ms)
        this.stopReading = reading.then(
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
      graceMs: this.opts.graceMs,
      killGraceMs: this.opts.killGraceMs,
      budgetMs,
      warn: (line) => console.warn(line),
    })
  }

  /**
   * Settles once the tree is seen empty, or once table reads keep failing and every remembered PID
   * is gone. It neither extends a close nor sends any more termination requests.
   */
  async observeItsEnd(): Promise<void> {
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
        // Wait for a live sampling read so table reads do not overlap; it has no limit of its own.
        if (!(await finishesWithin(this.sampling, OBSERVER_READ_LIMIT_MS)))
          throw new Error('the background process-table read has not finished')
        await this.stopReading
        const endedAt = this.endedAt
        if (endedAt !== null) {
          const reading = await this.processTable(OBSERVER_READ_LIMIT_MS, 'late')
          if (reading !== null && reading.at >= endedAt) {
            unavailable = false
            const known = [...this.known.values()]
            const identities = new Set([pid, ...known.map((row) => row.pid)])
            const unknown = reading.rows.some(
              (row) => row.created <= 0n && (identities.has(row.pid) || identities.has(row.ppid)),
            )
            const tree = treeOf(reading.rows, { pid, startedAt: this.startedAt, endedAt }, known)
            this.remember(tree, reading.at)
            if (!unknown && tree.length === 0) return
          }
        }
      } catch {
        // Retry failed queries; they do not establish which descendants remain.
      }
      if (!unavailable) failedSince = null
      else if (this.endedAt !== null) {
        failedSince ??= performance.now()
        if (
          performance.now() - failedSince >= TABLE_FAILURE_RELEASE_MS &&
          this.rememberedPidsAreGone(pid)
        ) {
          console.warn(
            `${this.name} ${String(pid)}: releasing the transcript after persistent process-table ` +
              'failures; the leader exited and all remembered PIDs are gone, but unobserved ' +
              'descendants may still be running and writing the transcript',
          )
          return
        }
      }
      pauseMs = Math.min(pauseMs * 2, 30_000)
    }
  }

  /** Number-only probes can hold a reused PID, but never signal or adopt it. */
  private rememberedPidsAreGone(leader: number): boolean {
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

  private awaitExit(ms: number): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout>
    const timed = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), ms)
      if (typeof timer.unref === 'function') timer.unref()
    })
    return Promise.race([this.exited.then(() => true), timed]).finally(() => clearTimeout(timer))
  }
}
