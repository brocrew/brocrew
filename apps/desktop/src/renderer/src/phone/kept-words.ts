import { watch } from 'vue'
import type { SavedDrafts } from '../../../shared/saved-drafts'
import type { PhoneMessageOnItsWay, PhoneWire } from '../client-provider/phone'
import { draftSlot, takenOutOfTheBox, type DraftBook } from '../lib/drafts'
import { draftsToSave, restoreDrafts, withCardDrafts } from '../lib/kept-drafts'
import type { PersonsQueue } from '../lib/persons-queue-contract'

/**
 * What is typed and not sent, kept by this tab for when the phone's browser loads the page again.
 * The tab's own storage is not shared with another workspace's page or another tab.
 */
interface KeptWords extends SavedDrafts {
  messages: PhoneMessageOnItsWay[]
}
const KEPT_WORDS = 'brocrew.phone.words'

/** Brings back what this tab kept, then keeps every change. `say` hears why a message didn't go. */
export function keepTheWords(
  drafts: DraftBook,
  persons: PersonsQueue,
  wire: Pick<PhoneWire, 'messagesOnTheirWay' | 'whatBecameOf'>,
  say: (sessionId: string, why: string) => void,
): void {
  const typed = withCardDrafts(drafts, persons)
  bringBack(sessionStorage.getItem(KEPT_WORDS))
  watch(
    () =>
      JSON.stringify({
        drafts: draftsToSave(typed).drafts,
        messages: wire.messagesOnTheirWay(),
      } satisfies KeptWords),
    (words) => sessionStorage.setItem(KEPT_WORDS, words),
  )

  function bringBack(words: string | null): void {
    if (words === null) return
    const kept = JSON.parse(words) as KeptWords
    restoreDrafts(typed, kept)
    // One that was on its way is still being sent until the Mac says what became of it.
    for (const sessionId of new Set(kept.messages.map((message) => message.sessionId))) {
      const messages = kept.messages.filter((message) => message.sessionId === sessionId)
      void drafts.send(draftSlot(sessionId), async () => {
        await Promise.all(messages.map(settle))
        // Each that went has left the box already.
        return false
      })
    }
  }

  async function settle(message: PhoneMessageOnItsWay): Promise<void> {
    const { went, said } = await wire.whatBecameOf(message)
    if (said !== null) say(message.sessionId, said)
    if (!went) return
    const slot = draftSlot(message.sessionId)
    drafts.write(slot, takenOutOfTheBox(drafts.read(slot), message.text))
    const sent = new Set(message.attachments.map((file) => file.path))
    drafts.paths.write(
      slot,
      drafts.paths.read(slot).filter((file) => !sent.has(file.path)),
    )
  }
}
