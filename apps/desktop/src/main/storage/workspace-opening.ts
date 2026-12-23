import type { Worker } from 'node:worker_threads'
import { logInfo } from '../logging/log'
import {
  openFailureFrom,
  type OpenFailure,
  type WorkspaceDatabaseOpening,
} from '../db/open-workspace-database'

type Opening = Omit<
  WorkspaceDatabaseOpening,
  'openFailed' | 'migrate' | 'warn' | 'indexed' | 'building'
>

/**
 * The start's database open, run on the storage worker: open, refuse a newer database, migrate and
 * import the side files, then close, so main opens a database that is ready. A failure comes back
 * as the error the open would have thrown on main. A quit waits for the worker to exit, never ends
 * it: a worker ended inside a SQLite call takes the whole app down. Once the migrations have ended,
 * a quit no longer waits: what is left is building indexes, which SQLite rolls back if the process
 * ends mid-build, and the next open builds them again.
 */
export function workspaceOpening(start: (request: { kind: 'open'; opening: Opening }) => Worker): {
  open(
    opening: Opening,
    migration: { begun(): void; ended(): void; building(done: number, total: number): void },
  ): Promise<void>
  stop(): Promise<void>
} {
  let stopped = false
  let exited: Promise<void> = Promise.resolve()
  let migrated = false
  return {
    open: (opening, migration) =>
      new Promise((resolve, reject) => {
        if (stopped) {
          reject(new Error('The workspace is closing.'))
          return
        }
        const current = start({ kind: 'open', opening })
        migrated = false
        let answer: { ok: boolean; value: OpenFailure | null; error?: string } | undefined
        let problem: Error | undefined
        current.on('message', (message) => {
          if ('migrating' in message) migration.begun()
          else if ('migrated' in message) {
            migrated = true
            migration.ended()
          } else if ('warning' in message) console.warn(message.warning)
          else if ('indexed' in message) logInfo('database', message.indexed)
          else if ('building' in message)
            migration.building(message.building.done, message.building.total)
          else answer = message
        })
        current.once('error', (error) => {
          problem = error
        })
        exited = new Promise<void>((done) => {
          current.once('exit', (code) => {
            if (answer?.ok && answer.value !== null) reject(openFailureFrom(answer.value))
            else if (stopped || code !== 0 || problem || !answer?.ok)
              reject(problem ?? new Error(answer?.error ?? 'The workspace database did not open.'))
            else resolve()
            migrated = false
            done()
          })
        })
      }),
    async stop() {
      stopped = true
      if (!migrated) await exited
    },
  }
}
