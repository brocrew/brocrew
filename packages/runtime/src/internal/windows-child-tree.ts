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

/** The budget of the second try, behind the close. */
const LATE_END_MS = 30_000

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
   * What the readings since the stop found, kept after it exits so its children are found. Nothing
   * is read before: a window that a command opened for the person would count as the program's.
   */
  private readonly known = new Map<string, KnownRow>()
  private endedAt: bigint | null = null
  private readonly exited: Promise<void>
  /** The stop's own reading, which the next one waits for. */
  private stopReading: Promise<unknown> | null = null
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
      awaitLeader: (ms) => finishesWithin(this.exited, ms),
      endLeader: () => {
        this.child.kill()
      },
      known: () => [...this.known.values()],
      remember: (rows, at) => this.remember(rows, at),
      read: (ms) => {
        const reading = this.processTable(ms)
        this.stopReading = reading.catch(() => null)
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
   * After an {@link end} that did not see all of it gone. The first reading of the process table can
   * take longer than a close may wait: then what the next one finds is ended behind the close.
   */
  async finish(): Promise<void> {
    await this.stopReading
    if (!(await this.end(LATE_END_MS))) await this.observeItsEnd()
  }

  /**
   * Settles once the tree is seen empty, or once table reads keep failing and every remembered PID
   * is gone. It neither extends a close nor sends any more termination requests.
   */
  private async observeItsEnd(): Promise<void> {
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
    for (const row of rows)
      this.known.set(`${String(row.pid)}:${String(row.created)}`, { ...row, seenAt: at })
  }
}
