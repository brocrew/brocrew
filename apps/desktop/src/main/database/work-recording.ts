import type { RuntimeEvent } from '@brobot2/runtime'
import type { RuntimeEventMessage } from '../../shared/runtime-ipc'
import type {
  RecordOrdinaryWorkChangeInput,
  RecordedOrdinaryWorkChange,
  RecordHeldWordEndingInput,
  RecordedHeldWordEnding,
  RecordHeldWordsInput,
  RecordedHeldWords,
  RecordQuestionRowInput,
  RecordedQuestionRow,
  RecordScheduledWorkInput,
  RecordedScheduledWork,
  RecordWorkUpdateInput,
  RecordedWorkUpdate,
} from './work'

export interface BeginWorkRecordingInput {
  readonly conversation: string
  readonly previousOrdinal: number
}

export type LiveOrdinaryWorkChangeInput = Omit<RecordOrdinaryWorkChangeInput, 'owner'> & {
  readonly minimumOrdinal: number
}
export type LiveHeldWordEndingInput = Omit<RecordHeldWordEndingInput, 'owner'> & {
  readonly minimumOrdinal: number
}
export type LiveHeldWordsInput = Omit<RecordHeldWordsInput, 'owner'> & {
  readonly minimumOrdinal: number
}
export type LiveQuestionRowInput = Omit<RecordQuestionRowInput, 'owner'> & {
  readonly minimumOrdinal: number
}
export type LiveScheduledWorkInput = Omit<RecordScheduledWorkInput, 'owner'> & {
  readonly minimumOrdinal: number
}
export type LiveWorkUpdateInput = Omit<RecordWorkUpdateInput, 'owner'> & {
  readonly owner: Pick<RecordWorkUpdateInput['owner'], 'minimumOrdinal' | 'deferOrdinary'>
}

export interface RecordProviderEventInput {
  readonly minimumOrdinal: number
  readonly event: RuntimeEvent
  readonly at: number
}

export type RecordedProviderEvent =
  | {
      readonly is: 'written'
      readonly entry: RuntimeEventMessage & { readonly event: RuntimeEvent }
      readonly nextOrdinal: number
    }
  | (Extract<RecordedOrdinaryWorkChange, { is: 'failed' }> & {
      readonly allocatedOrdinal: number | null
    })

/** The captured live owner keeps this facet when another life takes its conversation's place. */
export interface WorkRecording {
  recordProviderEvent(input: RecordProviderEventInput): Promise<RecordedProviderEvent>
  recordOrdinaryWorkChange(input: LiveOrdinaryWorkChangeInput): Promise<RecordedOrdinaryWorkChange>
  recordHeldWordEnding(input: LiveHeldWordEndingInput): Promise<RecordedHeldWordEnding>
  recordHeldWords(input: LiveHeldWordsInput): Promise<RecordedHeldWords>
  recordQuestionRow(input: LiveQuestionRowInput): Promise<RecordedQuestionRow>
  recordScheduledWork(input: LiveScheduledWorkInput): Promise<RecordedScheduledWork>
  recordWorkUpdate(input: LiveWorkUpdateInput): Promise<RecordedWorkUpdate>
}
