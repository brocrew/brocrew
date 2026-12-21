import { withWorkerMemory } from '../worker-memory'
import startWorker from './past-work-search.worker?nodeWorker'
import { PastWorkSearchReader } from '../database/past-work-search-reader'

export function startPastWorkSearch(file: string): PastWorkSearchReader {
  return new PastWorkSearchReader(() =>
    withWorkerMemory('past-work-search', () =>
      startWorker({
        workerData: { file },
      }),
    ),
  )
}
