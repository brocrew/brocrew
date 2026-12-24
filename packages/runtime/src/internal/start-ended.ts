import { StartFailed } from '../runtime'
import { StdioExited } from './stdio-transport'

/** A start's error as the app tells it apart: a program that exited meanwhile did not start. */
export const startEndedBy = (error: unknown): unknown =>
  error instanceof StdioExited
    ? new StartFailed(error.message, { cause: error, printed: error.printed, programEnded: true })
    : error
