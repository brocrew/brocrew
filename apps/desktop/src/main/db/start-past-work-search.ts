import { withWorkerMemory } from '../worker-memory'
import startWorker from './past-work-search.worker?nodeWorker'
import { PastWorkSearchReader } from '../database/past-work-search-reader'

export function startPastWorkSearch(): PastWorkSearchReader {
  return new PastWorkSearchReader((file, closing) =>
    withWorkerMemory('past-work-search', () =>
      startWorker({
        workerData: { file, closing },
      }),
    ),
  )
}
