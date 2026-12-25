/**
 * 731 · How much waits on the person is counted in the main process. Main pushes the number to every
 * window when it changes and answers a read of it, so a window that opens late, or reloads, starts
 * from the number the Dock shows.
 */
export const WAITING_COUNT_CHANNEL = 'app:waiting-count'
export const WAITING_COUNT_READ_CHANNEL = 'app:waiting-count-read'

export type WaitingByConversation = Readonly<Record<string, number>>

export interface WaitingCountReading {
  readonly count: number
  readonly byConversation: WaitingByConversation
}

export interface WaitingCountBridge {
  read(): Promise<WaitingCountReading | null>
  onWaitingCount(
    listener: (count: number, byConversation: WaitingByConversation) => void,
  ): () => void
}

/** Whether the person wants the Dock, taskbar and badge to say when something needs them. */
export const ATTENTION_PREFERENCE_READ_CHANNEL = 'app:attention-preference-read'
export const ATTENTION_PREFERENCE_WRITE_CHANNEL = 'app:attention-preference-write'

/** Arrival numbers never wrap within a run. */
export const MAX_ATTENTION_ARRIVAL = Number.MAX_SAFE_INTEGER

export interface AttentionSignal {
  readonly enabled: boolean
  readonly count: number
  /** Increasing within a run, and unchanged when only the badge or the preference changes. */
  readonly arrival: number
}
