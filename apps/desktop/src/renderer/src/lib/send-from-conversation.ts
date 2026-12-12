import type { HandedPath } from '../../../shared/attachment-contracts'
import type { SendIntent, SessionStore } from './session-store-contract'

export function sendFromConversation(
  store: Pick<SessionStore, 'isLaunching' | 'get' | 'send'>,
  sessionId: string,
  text: string,
  intent: SendIntent,
  attachments: HandedPath[],
  continueIt: () => Promise<boolean>,
): Promise<boolean> {
  const starting = store.isLaunching(sessionId)
  const record = store.get(sessionId)
  if ((record === null || record.phase === 'recorded') && !starting) return continueIt()
  return store.send(sessionId, text, starting ? 'queue' : intent, attachments)
}
