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

/** The captured live owner keeps this facet when another life takes its conversation's place. */
export interface WorkRecording {
  recordOrdinaryWorkChange(input: LiveOrdinaryWorkChangeInput): Promise<RecordedOrdinaryWorkChange>
  recordHeldWordEnding(input: LiveHeldWordEndingInput): Promise<RecordedHeldWordEnding>
  recordHeldWords(input: LiveHeldWordsInput): Promise<RecordedHeldWords>
  recordQuestionRow(input: LiveQuestionRowInput): Promise<RecordedQuestionRow>
  recordScheduledWork(input: LiveScheduledWorkInput): Promise<RecordedScheduledWork>
  recordWorkUpdate(input: LiveWorkUpdateInput): Promise<RecordedWorkUpdate>
}
