import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'

/** The recordings and texts on their way; agents work in the temp folder, so not there. */
export const speechFolder = (userData: string): string => join(userData, 'dictation')

/** What is on its way to a plugin: files only while that takes. */
export class SpeechFiles {
  constructor(private readonly folder: string) {
    // What a quit or a crash in the middle left behind; nothing clears Windows' temp folder.
    try {
      rmSync(this.folder, { recursive: true, force: true })
    } catch (error) {
      console.warn('Files left behind could not be deleted.', error)
    }
  }
  async newFolder(): Promise<string> {
    mkdirSync(this.folder, { recursive: true, mode: 0o700 })
    return mkdtemp(join(this.folder, 'recording-'))
  }
  async remove(folder: string): Promise<void> {
    await rm(folder, { recursive: true, force: true, maxRetries: 5 }).catch((error: unknown) =>
      console.warn('A file could not be deleted.', error),
    )
  }
}

/** The work on its way, each ended by its id, and all of it when the app closes. */
export class OnItsWay {
  private readonly running = new Map<string, AbortController>()
  private readonly closing = new AbortController()
  readonly ending = this.closing.signal
  get size(): number {
    return this.running.size
  }
  async run<T>(work: (signal: AbortSignal) => Promise<T>, id: string = randomUUID()): Promise<T> {
    // Counted before the first wait: one more press must find its place taken.
    const abort = new AbortController()
    this.running.set(id, abort)
    try {
      return await work(AbortSignal.any([abort.signal, this.ending]))
    } finally {
      this.running.delete(id)
    }
  }
  cancel(id: string): void {
    this.running.get(id)?.abort()
  }
  cancelAll(): void {
    for (const abort of this.running.values()) abort.abort()
  }
  close(): void {
    this.closing.abort()
  }
}
