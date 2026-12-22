import { withWorkerMemory } from '../worker-memory'
import startWorker from './limits-reader.worker?nodeWorker'

export function startLimitsReader(file: string) {
  return withWorkerMemory('limits-reader', () =>
    startWorker({
      workerData: { file },
      resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 16 },
    }),
  )
}
