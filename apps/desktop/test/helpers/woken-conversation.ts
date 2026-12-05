import { afterEach, beforeEach } from 'vitest'
import type { AppDatabase } from '../../src/main/db/connection'
import type { SessionStore } from '../../src/main/db/session-store'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { scratchStore, storedConversation } from './scratch-host'

export const ID = 'sess_woken'

let userData: string
export let db: AppDatabase
export let store: SessionStore
let clock: number
let ordinal: number

export const put = (...events: TranscriptEvent[]): void => {
  for (const event of events) store.append(ID, ordinal++, event, (clock += 1_000))
}
export const says = (text: string): TranscriptEvent => ({ type: 'assistant_message', text })
export const background = (summary: string): TranscriptEvent =>
  ({
    type: 'background_work',
    ended: { id: 'b1', outcome: 'completed', summary },
    source: 'task_notification',
  }) as TranscriptEvent

/** Before each test, one conversation in a fresh store for its rows to be planted in. */
export function useAWokenConversation(prefix: string): void {
  let close: () => void
  beforeEach(() => {
    clock = 5_000_000
    ordinal = 0
    ;({ folder: userData, db, store, close } = scratchStore(prefix, () => clock))
    storedConversation(store, ID, { cwd: userData, profileId: 'worker' })
  })
  afterEach(() => close())
}
