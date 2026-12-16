import { observeDatabaseMemory } from '../database-memory'
import Database from 'better-sqlite3'
import type { Worker } from 'node:worker_threads'
import type {
  LiveJournal,
  LiveJournalStep,
  SwitchLiveJournal,
} from '../database/sqlite/evidence/recovery'

/** What the check of a copy found. */
export type CopyCheck =
  /** The copy is one file and SQLite found nothing wrong. */
  | { readonly kind: 'ok'; readonly sha256?: string }
  /** SQLite's check found damage, or failed on it: the data is damaged. Not retried. */
  | { readonly kind: 'damaged'; readonly check: string }
  /** The copy could not be opened or made one file, or its check could not run. Retried. */
  | { readonly kind: 'failed'; readonly message: string }

/** Checks a copy and says what it found. */
export type VerifyCopy = (copy: string, readonly?: boolean) => Promise<CopyCheck>

/** What a check worker is handed. */
export interface CopyCheckRequest {
  readonly copy: string
  readonly hashOnly?: boolean
  readonly readonly?: boolean
  /** Runs this step on the closed live database at `copy` instead of checking a copy. */
  readonly liveJournal?: LiveJournalStep
  /** A test's hold: the check's thread is kept this long before it starts. */
  readonly holdMs?: number
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

export function checkTheCopy(copy: string, holdMs = 0, readonly = false): CopyCheck {
  if (holdMs > 0) {
    // Holds this thread, as a long check would.
    const until = performance.now() + holdMs
    while (performance.now() < until) {
      /* held */
    }
  }
  let db: Database.Database
  try {
    db = new Database(copy, { fileMustExist: true, readonly })
    observeDatabaseMemory(db, 'recovery-check')
  } catch (error) {
    return { kind: 'failed', message: messageOf(error) }
  }
  try {
    if (!readonly) {
      const mode = String(db.pragma('journal_mode = DELETE', { simple: true }))
      if (mode !== 'delete')
        return {
          kind: 'failed',
          message: `SQLite kept the copy in ${mode} mode, so it is not one file`,
        }
    }
    // Some damage makes the check itself fail rather than report; either way the data is damaged.
    let check: string
    try {
      check = String(db.pragma('integrity_check', { simple: true }))
    } catch (error) {
      check = messageOf(error)
    }
    return check === 'ok' ? { kind: 'ok' } : { kind: 'damaged', check }
  } catch (error) {
    return { kind: 'failed', message: messageOf(error) }
  } finally {
    db.close()
  }
}

/** Whether a worker's message says its work failed, and why. */
const saysItFailed = (one: { kind?: unknown; message?: unknown }): boolean =>
  one.kind === 'failed' && typeof one.message === 'string'

/** Whether a worker's message is a journal switch's answer. */
function aSwitch(value: unknown): value is LiveJournal {
  if (typeof value !== 'object' || value === null) return false
  const one = value as { kind?: unknown; mode?: unknown; message?: unknown }
  return (one.kind === 'set' && typeof one.mode === 'string') || saysItFailed(one)
}

/** Whether a worker's message is a check's answer. */
function anAnswer(value: unknown): value is CopyCheck {
  if (typeof value !== 'object' || value === null) return false
  const one = value as { kind?: unknown; check?: unknown; message?: unknown }
  return (
    one.kind === 'ok' ||
    (one.kind === 'damaged' && typeof one.check === 'string') ||
    saysItFailed(one)
  )
}

/**
 * Checks copies in workers. A quit asks each to stop and waits for it to exit: a hash stops at its
 * next read, and a SQLite check runs to the end of its statement, as a worker ended inside a SQLite
 * call takes the whole app down.
 */
export interface CopyVerifier {
  readonly verify: VerifyCopy
  /** The live database's journal switch, run in a worker: it writes, and can wait on the disk. */
  readonly switchLiveJournal: SwitchLiveJournal
  stop(): Promise<void>
}

export function verifyInAWorker(
  start: (request: CopyCheckRequest) => Worker,
  holdMs?: number,
): CopyVerifier {
  const live = new Map<Worker, Promise<void>>()
  let stopped = false
  /**
   * One worker for one request; `failed` turns what stopped `name` into its answer, and `closing`
   * says a quit did.
   */
  const inAWorker = <T>(
    request: CopyCheckRequest,
    name: string,
    isAnswer: (message: unknown) => message is T,
    failed: (message: string, closing: boolean) => T,
  ): Promise<T> =>
    new Promise((resolve) => {
      if (stopped) {
        resolve(failed(`${name} was not started, as BroCrew is closing`, true))
        return
      }
      let worker: Worker
      try {
        worker = start(request)
      } catch (error) {
        resolve(failed(`${name} could not start: ${messageOf(error)}`, false))
        return
      }
      let answer: T | undefined
      worker.on('message', (message: unknown) => {
        if (answer === undefined && !stopped && isAnswer(message)) answer = message
      })
      worker.on('error', (error) => {
        answer ??= failed(`${name} stopped: ${messageOf(error)}`, false)
      })
      live.set(
        worker,
        new Promise<void>((exited) => {
          worker.once('exit', (code) => {
            live.delete(worker)
            resolve(
              stopped
                ? failed(`${name} was ended, as BroCrew is closing`, true)
                : (answer ??
                    failed(`${name} ended without an answer (exit ${String(code)})`, false)),
            )
            exited()
          })
        }),
      )
    })
  const verify: VerifyCopy = (copy, readonly = false) =>
    inAWorker<CopyCheck>(
      {
        copy,
        ...(holdMs === undefined ? {} : { holdMs }),
        ...(readonly ? { readonly: true } : {}),
      },
      'its check',
      anAnswer,
      (message) => ({ kind: 'failed', message }),
    )
  const switchLiveJournal: SwitchLiveJournal = (file, step) =>
    inAWorker<LiveJournal>(
      { copy: file, liveJournal: step },
      'the journal switch',
      aSwitch,
      (message, closing) => ({ kind: 'failed', message, ...(closing ? { closing: true } : {}) }),
    )
  return {
    verify,
    switchLiveJournal,
    async stop() {
      stopped = true
      const exits = [...live.values()]
      for (const worker of live.keys()) worker.postMessage({ kind: 'stop' })
      await Promise.all(exits)
    },
  }
}
