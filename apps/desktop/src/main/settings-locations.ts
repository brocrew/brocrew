import type { EventEmitter } from 'node:events'
import type { Worker } from 'node:worker_threads'

/**
 * Where each folder's Claude local settings file was last found. Finding one runs git, so it
 * runs in a worker (local-settings-locator.worker.ts).
 */
export interface SettingsLocations {
  /** The files found so far for these folders, each once; a folder not found yet is left out. */
  known(folders: readonly string[]): string[]
  /** The folders among these whose file has never been found. */
  unfound(folders: readonly string[]): string[]
  /**
   * One locate runs at a time: a call whose folders it covers shares it; any other waits, then
   * tries again. A failed locate keeps what was known.
   */
  refresh(folders: readonly string[]): Promise<void>
}

export function settingsLocations(
  locate: (folders: readonly string[]) => Promise<ReadonlyMap<string, string>>,
): SettingsLocations {
  const found = new Map<string, string>()
  let running: { readonly folders: ReadonlySet<string>; readonly done: Promise<void> } | null = null
  const start = (folders: readonly string[]): Promise<void> => {
    const done = locate(folders)
      .then((located) => {
        for (const [folder, file] of located) found.set(folder, file)
      })
      .catch((error: unknown) => {
        console.warn(
          `could not find where the kept rules are: ${error instanceof Error ? error.message : String(error)}`,
        )
      })
      .finally(() => {
        if (running?.done === done) running = null
      })
    running = { folders: new Set(folders), done }
    return done
  }
  const refresh = (folders: readonly string[]): Promise<void> => {
    const now = running
    if (now === null) return start(folders)
    if (folders.every((folder) => now.folders.has(folder))) return now.done
    return now.done.then(() => refresh(folders))
  }
  return {
    known: (folders) => [
      ...new Set(
        folders.flatMap((folder) => {
          const file = found.get(folder)
          return file === undefined ? [] : [file]
        }),
      ),
    ],
    unfound: (folders) => folders.filter((folder) => !found.has(folder)),
    refresh,
  }
}

export function locateOffTheMainThread(
  worker: Pick<EventEmitter, 'once'> & Pick<Worker, 'postMessage' | 'terminate'>,
  folders: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  return new Promise((resolve, reject) => {
    let settled = false
    const settle = (then: () => void): void => {
      if (settled) return
      settled = true
      void worker.terminate()
      then()
    }
    worker.once('message', (pairs: [string, string][]) => settle(() => resolve(new Map(pairs))))
    worker.once('error', (error: Error) => settle(() => reject(error)))
    worker.once('exit', (code: number) =>
      settle(() => reject(new Error(`the search for kept rules stopped (exit ${String(code)})`))),
    )
    worker.postMessage(folders)
  })
}
