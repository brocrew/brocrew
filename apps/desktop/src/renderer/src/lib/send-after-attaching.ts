import type { HandedPath } from '../../../shared/attachment-contracts'
import type { ConversationStartChoice } from '../../../shared/runtime-ipc'
import { draftKey } from './drafts'
import type { DraftBook, DraftHanding } from './drafts'
import type { SendIntent } from './session-store'

/** Said beside the box when the file a Send was waiting for did not attach. */
const NOT_SENT_NO_FILE = "Not sent: the file didn't attach."

/**
 * What a Send pressed while a file was attaching waits for. When a file doesn't attach, one line
 * beside the box says the message wasn't sent.
 */
export async function attachedForSend(handing: DraftHanding): Promise<boolean> {
  if (await handing.settle()) return true
  handing.refuse(NOT_SENT_NO_FILE)
  return false
}

/**
 * A Send pressed while a file was still attaching, whose composer closed before the file was in:
 * the press goes once it is, with what the box then holds. If the file does not attach, nothing
 * goes, the box keeps its words, and one line there says so.
 */
export async function sendOnceAttached(
  drafts: DraftBook,
  key: string,
  send: (text: string, attachments: HandedPath[]) => Promise<void>,
): Promise<void> {
  const handing = drafts.paths.handing(key)
  if (!(await attachedForSend(handing))) return
  const text = drafts.read(key).trimEnd()
  // Sent meanwhile by a press made on coming back, or the conversation's draft is gone.
  if (text === '' && handing.staged.length === 0) return
  await send(text, [...handing.staged])
}

/** Keep the choice shown when an attaching file outlives its composer. */
export function createSendAfterAttaching(
  drafts: DraftBook,
  readChoice: () => ConversationStartChoice | null | undefined,
  send: (
    text: string,
    intent: SendIntent,
    attachments: HandedPath[],
    sessionId: string,
    choice?: ConversationStartChoice,
  ) => Promise<void>,
): (sessionId: string, intent: SendIntent) => void {
  const choice = readChoice() ?? undefined
  return (sessionId, intent): void => {
    void sendOnceAttached(drafts, draftKey(sessionId), (text, attachments) =>
      send(text, intent, attachments, sessionId, choice),
    )
  }
}
