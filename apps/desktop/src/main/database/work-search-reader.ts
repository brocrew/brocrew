import type { Worker } from 'node:worker_threads'
import {
  WORK_SEARCH_BOUNDS,
  workSearchQuery,
  workSearchResult,
  type WorkSearchQuery,
  type WorkSearchResult,
} from '../../shared/work-search'

export interface WorkSearchReader {
  read(caller: string, query: WorkSearchQuery): Promise<WorkSearchResult>
  close(): Promise<void>
}

export class WorkSearchWorkerReader implements WorkSearchReader {
  private timer: ReturnType<typeof setTimeout> | undefined
  private closed = false
  private active: Worker | undefined
  private exiting: Promise<void> | undefined
  private readonly waiting: Array<() => void> = []

  constructor(private readonly start: (caller: string, query: WorkSearchQuery) => Worker) {}

  async read(caller: string, input: WorkSearchQuery): Promise<WorkSearchResult> {
    const parsed = workSearchQuery.safeParse(input)
    if (!parsed.success) return { ok: false, reason: 'invalid' }
    if (this.closed) return { ok: false, reason: 'unavailable' }
    if (this.active !== undefined) {
      if (this.waiting.length === WORK_SEARCH_BOUNDS.waiting) return { ok: false, reason: 'busy' }
      return await new Promise<WorkSearchResult>((resolve) => {
        this.waiting.push(() => {
          void this.read(caller, parsed.data).then(resolve)
        })
      })
    }
    let worker: Worker
    try {
      worker = this.start(caller, parsed.data)
    } catch {
      this.waiting.shift()?.()
      return { ok: false, reason: 'unavailable' }
    }
    this.active = worker
    let result: WorkSearchResult = { ok: false, reason: 'unavailable' }
    let discarded = false
    let received = false
    let progress: WorkSearchResult | undefined
    let reportFailure!: () => void
    const failure = new Promise<WorkSearchResult>((resolve) => {
      reportFailure = () => resolve(result)
    })
    let finishOnIdle!: () => void
    const deadline = new Promise<WorkSearchResult>((resolve) => {
      finishOnIdle = () => {
        const partial =
          !discarded && !this.closed && !(received && !result.ok) ? progress : undefined
        discarded = true
        result = partial ?? { ok: false, reason: 'unavailable' }
        resolve(result)
      }
    })
    const watch = () => {
      if (this.closed) return
      clearTimeout(this.timer)
      this.timer = setTimeout(finishOnIdle, WORK_SEARCH_BOUNDS.workerMs)
    }
    const exit = new Promise<void>((resolve) => {
      worker.on('message', (message: unknown) => {
        if (discarded) return
        if (received) {
          discarded = true
          result = { ok: false, reason: 'unavailable' }
          reportFailure()
          return
        }
        const checkpoint =
          typeof message === 'object' &&
          message !== null &&
          'kind' in message &&
          message.kind === 'progress' &&
          'result' in message
        const read = workSearchResult.safeParse(checkpoint ? message.result : message)
        if (
          checkpoint &&
          read.success &&
          read.data.ok &&
          !read.data.page.complete &&
          (read.data.page.next_cursor !== null ||
            (parsed.data.grouped === true && read.data.page.grouped !== undefined))
        ) {
          progress = read.data
          watch()
          return
        }
        received = true
        if (read.success && !checkpoint) result = read.data
        else {
          discarded = true
          reportFailure()
        }
      })
      worker.on('error', () => {
        discarded = true
        result = { ok: false, reason: 'unavailable' }
        reportFailure()
      })
      worker.once('exit', (code) => {
        if (code !== 0 || this.closed || discarded) result = { ok: false, reason: 'unavailable' }
        resolve()
      })
    })
    this.exiting = exit
    const settled = exit.then(() => {
      clearTimeout(this.timer)
      if (this.active === worker) this.active = undefined
      if (this.exiting === exit) this.exiting = undefined
      this.waiting.shift()?.()
      return result
    })
    watch()
    return await Promise.race([settled, deadline, failure])
  }

  async close(): Promise<void> {
    this.closed = true
    for (const resume of this.waiting.splice(0)) resume()
    clearTimeout(this.timer)
    await this.exiting
  }
}
