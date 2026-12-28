import type { HandedPath } from '../../../shared/attachment-contracts'
import type { ConversationStartChoice } from '../../../shared/runtime-ipc'
import type { SessionRecord } from './session-record'
import type { SendIntent, SessionStore } from './session-store-contract'

export function sendFromConversation(
  store: Pick<SessionStore, 'isLaunching' | 'get' | 'send'>,
  sessionId: string,
  text: string,
  intent: SendIntent,
  attachments: HandedPath[],
  launch: {
    firstChoice: {
      choiceFor(record: SessionRecord | null): ConversationStartChoice | null
      needsChoice(record: SessionRecord | null): boolean
    }
    choice: ConversationStartChoice | undefined
    continueIt(choice: ConversationStartChoice | undefined): Promise<boolean>
  },
  onScreen?: string,
): Promise<boolean> {
  const starting = store.isLaunching(sessionId)
  const record = store.get(sessionId)
  if ((record === null || record.phase === 'recorded') && !starting) {
    const selected = launch.choice ?? launch.firstChoice.choiceFor(record) ?? undefined
    if (launch.firstChoice.needsChoice(record) && selected === undefined)
      return Promise.resolve(false)
    return launch.continueIt(selected)
  }
  return store.send(sessionId, text, starting ? 'queue' : intent, attachments, onScreen)
}
