import type { TranscriptRead, TranscriptSnapshot } from '../../shared/last-exchange'
import {
  pastWorkSearchResult,
  type PastWorkSearchResult,
  type PastWorkSource,
} from '../../shared/past-work-search'
import { ReaderWorkerLifetime, type ReaderWorker } from '../db/reader-worker-lifetime'

type PastWorkRead =
  | { type: 'search'; source: PastWorkSource; caller: string; words: string }
  | { type: 'transcript'; session: string; query: TranscriptRead }

type Answer = PastWorkSearchResult | TranscriptSnapshot

const unavailable = { ok: false, reason: 'unavailable' } as const

/** Past-work searches and transcript reads share one worker and are answered in the order asked. */
export class PastWorkSearchReader {
  private readonly lifetime: ReaderWorkerLifetime<PastWorkRead, null, Answer>
  private searches = 0

  constructor(start: () => ReaderWorker) {
    this.lifetime = new ReaderWorkerLifetime<PastWorkRead, null, Answer>(
      start,
      Date.now,
      // A backstop for a worker that hangs without exiting: far above any search; its exit or error
      // ends the search sooner. A transcript read has none.
      (read) => (read.type === 'search' ? 180_000 : undefined),
      {
        bounds: { restarts: Infinity, restartWindowMs: 0 },
        unavailable: () => unavailable,
        replaces: () => false,
        accept: (result, read) => {
          if (read.type === 'transcript')
            return typeof result === 'object' && result !== null && 'lastExchange' in result
              ? (result as TranscriptSnapshot)
              : undefined
          const parsed = pastWorkSearchResult.safeParse(result)
          return parsed.success ? parsed.data : undefined
        },
      },
    )
  }

  async read(source: PastWorkSource, caller: string, words: string): Promise<PastWorkSearchResult> {
    if (this.searches >= 8) return unavailable
    this.searches++
    try {
      const result = await this.lifetime.read({ type: 'search', source, caller, words }, null)
      return 'ok' in result ? result : unavailable
    } finally {
      this.searches--
    }
  }

  async readTranscript(session: string, query: TranscriptRead): Promise<TranscriptSnapshot> {
    const result = await this.lifetime.read({ type: 'transcript', session, query }, null)
    if ('ok' in result) throw new Error('The workspace reader did not answer.')
    return result
  }

  close(): Promise<void> {
    return this.lifetime.close()
  }
}
