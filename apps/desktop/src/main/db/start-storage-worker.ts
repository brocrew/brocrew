import { withWorkerMemory } from '../worker-memory'
import startWorker from './storage.worker?nodeWorker'

export const startStorageWorker = (workerData: object) =>
  withWorkerMemory('storage', () =>
    startWorker({
      workerData,
      resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 8 },
    }),
  )
export const storageMaintenance = (maintenance: object) => startStorageWorker({ maintenance })
