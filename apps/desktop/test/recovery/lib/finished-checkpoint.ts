import {
  captureCheckpoint,
  type MakeCheckpointOptions,
} from '../../../src/main/recovery/checkpoint'

/** Make a finished recovery fixture through the same capture and finalization as the app. */
export async function finishedCheckpoint(options: MakeCheckpointOptions) {
  const captured = await captureCheckpoint(options)
  return captured.finish()
}
