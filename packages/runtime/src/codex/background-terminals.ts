import { nativeRun, commandInput } from '../native-run'
import {
  MAX_BACKGROUND_ID,
  MAX_BACKGROUND_TEXT,
  MAX_BACKGROUND_WORK,
  type BackgroundWork,
  type BackgroundWorkEnding,
} from '../background-work'
import type { RuntimeEvent } from '../events'
import { unrefTimers, type UnrefTimers } from '../internal/stall-watchdog'
import { isPlainRecord, readString, truncate } from '../wire-values'

/**
 * Codex's live PTY processes as `background_work`. The stream does not report when a detached
 * command ends, so `thread/backgroundTerminals/list` is the source of the level. A non-empty level
 * arms a poll; an empty one disarms it.
 */

export const BACKGROUND_TERMINALS_SOURCE = 'thread/backgroundTerminals/list'

/** Bounded because `nextCursor` is server-controlled. */
export const MAX_TERMINAL_PAGES = 8

/**
 * Re-read interval while something is listed; Codex sends no closing edge for a detached command.
 */
export const WHILE_RUNNING_MS = 2_000

/** Cap on the retry delay after failed reads. */
export const MAX_RETRY_MS = 30_000

/** Delay before the `n`-th consecutive retry: 2 s, 4 s, 8 s, capped at 30 s. */
export function retryDelay(failures: number): number {
  return Math.min(WHILE_RUNNING_MS * 2 ** Math.max(0, failures - 1), MAX_RETRY_MS)
}

interface Page {
  rows: BackgroundWork[]
  /** Rows without a usable `processId`. */
  skipped: number
  cursor: string | undefined
}

/**
 * Undefined when `processId`, the stop key, is empty or too long. `itemId` is the owning tool
 * call's id.
 */
function toWork(row: unknown): BackgroundWork | undefined {
  const id = readString(row, 'processId')
  if (id === '' || id.length > MAX_BACKGROUND_ID) return undefined
  const itemId = readString(row, 'itemId')
  const command = truncate(readString(row, 'command').trim(), MAX_BACKGROUND_TEXT - 1)
  return {
    id,
    run: nativeRun('command', {
      input: commandInput(readString(row, 'command'), readString(row, 'cwd')),
    }),
    ...(itemId !== '' && itemId.length <= MAX_BACKGROUND_ID ? { toolCallId: itemId } : {}),
    ...(command !== '' ? { description: command } : {}),
  }
}

/** One `ThreadBackgroundTerminalsListResponse`, read defensively as provider data. */
export function readTerminalPage(result: unknown): Page {
  const data = isPlainRecord(result) ? result['data'] : undefined
  const cursorValue = isPlainRecord(result) ? result['nextCursor'] : undefined
  const cursor = typeof cursorValue === 'string' && cursorValue !== '' ? cursorValue : undefined
  if (!Array.isArray(data)) return { rows: [], skipped: 0, cursor }
  const rows: BackgroundWork[] = []
  let skipped = 0
  for (const entry of data) {
    const item = toWork(entry)
    if (item === undefined) skipped += 1
    else rows.push(item)
  }
  return { rows, skipped, cursor }
}

/** `stopped` where Codex answered `terminated: true`; otherwise `unknown`. */
export function endingsBetween(
  before: readonly BackgroundWork[],
  after: readonly BackgroundWork[],
  weStopped: ReadonlySet<string>,
): BackgroundWorkEnding[] {
  const still = new Set(after.map((row) => row.id))
  const endings: BackgroundWorkEnding[] = []
  for (const row of before) {
    if (still.has(row.id)) continue
    endings.push({
      id: row.id,
      ...(row.toolCallId !== undefined ? { toolCallId: row.toolCallId } : {}),
      outcome: weStopped.has(row.id) ? 'stopped' : 'unknown',
      run: nativeRun('command', {
        input: row.run?.input,
        result: weStopped.has(row.id) ? 'Stopped' : undefined,
      }),
    })
  }
  return endings
}

export interface BackgroundTerminalsDeps {
  request(method: string, params: unknown): Promise<unknown>
  emit(event: RuntimeEvent): void
  /** This session's thread id, or `undefined` before the handshake has bound one. */
  threadId(): string | undefined
  /** False once the session is terminal. */
  open(): boolean
}

/**
 * Endings are computed against `level`; `confirmedStopped` holds ids Codex said it terminated,
 * which makes an ending `stopped`.
 */
export class BackgroundTerminals {
  private level: BackgroundWork[] = []
  private readonly confirmedStopped = new Set<string>()
  private inFlight: Promise<void> | null = null
  /** An edge that arrived during a refresh; collapsed into one follow-up. */
  private pending = false

  /** Timer for the next poll or retry, or null. */
  private watching: unknown = null
  /** The last level put on the stream, or null before the first. */
  private published: { ids: string; dropped: number } | null = null
  /** Consecutive failed reads, input to {@link retryDelay}; reset by the next successful read. */
  private failures = 0
  /**
   * Latch set by {@link BackgroundTerminals.close}. `open()` excludes only terminal states, so an
   * in-flight read could otherwise publish and re-arm the timer during teardown.
   */
  private closed = false

  constructor(
    private readonly deps: BackgroundTerminalsDeps,
    private readonly timers: UnrefTimers = unrefTimers,
  ) {}

  /** Stop watching for good; called from session teardown. */
  close(): void {
    this.closed = true
    if (this.watching !== null) this.timers.clearTimeout(this.watching)
    this.watching = null
  }

  private usable(): boolean {
    return !this.closed && this.deps.open()
  }

  /** Reads now, and settles once what that read found has been published. */
  async readNow(): Promise<void> {
    this.refresh()
    while (this.inFlight !== null) await this.inFlight
  }

  /**
   * A rejection passes through so the row does not claim a stop that never landed. The level is
   * re-read afterwards, since an answer is not proof the process ended.
   */
  async terminate(
    id: string,
    /** Told whether Codex said it ended the process. */
    said?: (terminated: boolean) => void,
  ): Promise<boolean> {
    const threadId = this.deps.threadId()
    if (threadId === undefined || !this.usable()) return false
    const answer = await this.deps.request('thread/backgroundTerminals/terminate', {
      threadId,
      processId: id,
    })
    if (isPlainRecord(answer) && answer['terminated'] === true) this.confirmedStopped.add(id)
    this.refresh()
    said?.(isPlainRecord(answer) && answer['terminated'] === true)
    // True once Codex answered, even with `{terminated:false}`.
    return true
  }

  /**
   * End the commands a stopped turn started, since `turn/interrupt` leaves them running. A refusal
   * does not stop the others. Returns the rows Codex said it ended.
   */
  async endTheseCommands(
    theTurns: (toolCallId: string) => boolean,
  ): Promise<{ readonly id: string; readonly toolCallId: string }[]> {
    const threadId = this.deps.threadId()
    if (threadId === undefined || !this.usable()) return []
    const { rows } = await this.readPages(threadId)
    const ended: { readonly id: string; readonly toolCallId: string }[] = []
    for (const row of rows) {
      const toolCallId = row.toolCallId
      if (toolCallId === undefined || !theTurns(toolCallId)) continue
      try {
        let terminated = false
        await this.terminate(row.id, (yes) => {
          terminated = yes
        })
        if (terminated) ended.push({ id: row.id, toolCallId })
      } catch {
        // A refusal ends nothing.
      }
    }
    while (this.inFlight !== null) await this.inFlight
    // Forget stop marks for ids absent from the level, so a later process Codex gives the same key
    // is not reported as `stopped`. Ids still listed keep their mark for the ending a later read publishes.
    for (const { id } of ended) {
      if (!this.level.some((row) => row.id === id)) this.confirmedStopped.delete(id)
    }
    return ended
  }

  /**
   * Only turn/completed refreshes here: Codex lists a command as a background terminal from its
   * start, so reading on item/started would publish foreground commands as background work.
   */
  note(method: string): void {
    if (method === 'turn/completed') this.refresh()
  }

  /**
   * Ask for the level and publish what changed. Fire-and-forget; single-flight with one coalesced
   * follow-up so overlapping answers cannot publish an older level last.
   */
  refresh(): void {
    if (this.closed) return
    if (this.inFlight !== null) {
      this.pending = true
      return
    }
    let failed = false
    this.inFlight = this.readAndPublish()
      .catch(() => {
        failed = true
      })
      .finally(() => {
        this.inFlight = null
        if (this.pending) {
          this.pending = false
          this.refresh()
          return
        }
        // A failed read re-arms only when no follow-up is owed.
        if (failed) this.retryLater()
      })
    void this.inFlight
  }

  /**
   * Retries only while rows are listed, since a later read is what withdraws them. Replaces any
   * armed timer.
   */
  private retryLater(): void {
    this.failures += 1
    if (this.level.length === 0 || !this.usable()) return
    if (this.watching !== null) this.timers.clearTimeout(this.watching)
    this.armTimer(retryDelay(this.failures))
  }

  /** Reads again after `delay`; the caller has already cleared any timer it replaces. */
  private armTimer(delay: number): void {
    this.watching = this.timers.setTimeout(() => {
      this.watching = null
      this.refresh()
    }, delay)
  }

  /** The timer starts from the last answer. */
  private watchWhile(running: boolean): void {
    if (this.watching !== null) {
      this.timers.clearTimeout(this.watching)
      this.watching = null
    }
    if (!running || !this.usable()) return
    this.armTimer(WHILE_RUNNING_MS)
  }

  private async readPages(threadId: string, maxRows = Infinity) {
    const rows: BackgroundWork[] = []
    let skipped = 0
    let cursor: string | undefined
    let pages = 0
    do {
      const page = readTerminalPage(
        await this.deps.request('thread/backgroundTerminals/list', {
          threadId,
          ...(cursor === undefined ? {} : { cursor }),
        }),
      )
      rows.push(...page.rows)
      skipped += page.skipped
      cursor = page.cursor
      pages += 1
    } while (cursor !== undefined && pages < MAX_TERMINAL_PAGES && rows.length <= maxRows)
    return { rows, cursor, skipped }
  }

  /** A failed read publishes nothing rather than an empty level. */
  private async readAndPublish(): Promise<void> {
    const threadId = this.deps.threadId()
    if (threadId === undefined || !this.usable()) return
    const { rows, cursor, skipped } = await this.readPages(threadId, MAX_BACKGROUND_WORK)
    this.failures = 0
    if (!this.usable()) return
    // A page-capped read is reported as a non-fatal error, not folded into `dropped`, because
    // the number of rows behind an unread cursor is unknown.
    if (cursor !== undefined && rows.length <= MAX_BACKGROUND_WORK) {
      this.deps.emit({
        type: 'error',
        fatal: false,
        message: `this conversation has more background commands running than ${MAX_TERMINAL_PAGES} pages of the provider's list can name; the list below is incomplete`,
      })
    }
    const running = rows.slice(0, MAX_BACKGROUND_WORK)
    const dropped = skipped + (rows.length - running.length)
    this.watchWhile(running.length > 0)
    const before = this.level
    this.level = running
    const gone = endingsBetween(before, running, this.confirmedStopped)
    for (const ending of gone) {
      this.confirmedStopped.delete(ending.id)
      this.deps.emit({
        type: 'background_work',
        ended: ending,
        source: BACKGROUND_TERMINALS_SOURCE,
      })
    }
    // Publish only on change; most turn-end reads answer "nothing running" and would otherwise add
    // a frame per turn to the wire and ledger.
    if (this.sameAsPublished(running, dropped) && gone.length === 0) return
    this.published = { ids: running.map((row) => row.id).join('\u0000'), dropped }
    this.deps.emit({
      type: 'background_work',
      running,
      ...(dropped > 0 ? { dropped } : {}),
      source: BACKGROUND_TERMINALS_SOURCE,
    })
  }

  private sameAsPublished(running: readonly BackgroundWork[], dropped: number): boolean {
    return (
      this.published !== null &&
      this.published.dropped === dropped &&
      this.published.ids === running.map((row) => row.id).join('\u0000')
    )
  }
}
