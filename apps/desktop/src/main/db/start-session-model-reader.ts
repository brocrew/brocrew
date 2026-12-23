import { modelLinkReaderIn } from './session-model-reader'
import startWorker from './session-model-launches.worker?nodeWorker'
import type { ModelLinkReader } from '../database/session-models'

export function startSessionModelReader(file: string): ModelLinkReader {
  return modelLinkReaderIn((stop) =>
    startWorker({
      workerData: { file, stop },
      resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 8 },
    }),
  )
}
