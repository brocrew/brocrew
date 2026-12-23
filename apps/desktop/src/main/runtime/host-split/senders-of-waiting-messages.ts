import type { SessionStore } from '../../db/session-store'
import type { LedgerWrites } from './ledger-writes'
import { isRunnableHeldMessage, type WhereHeldWordsWait } from './deliveries'
import { newQueuedMessageId } from '../queued-message'
import { capped, PREVIEW_CAP, previewOf } from '../../../shared/last-exchange'
import { providerFailureDiagnosis } from '../../../shared/work-reconciliation'

interface Host {
  theOneInItsPlace(conversation: string): string
  named(conversation: string): string
  holdUntilItStarts: LedgerWrites['holdUntilItStarts']
  wake(target: string, stillGoes: () => boolean): Promise<boolean>
}

/**
 * Agents were told that what they sent would go by itself once a server was back. When the one
 * start made for it is refused, each hears so once per message, and that the message is kept.
 */
export class SendersOfWaitingMessages {
  /** The messages whose sender has heard, and the notices on their way with whom they are about. */
  private readonly told = new Set<string>()
  private readonly notices = new Map<string, string>()

  constructor(
    private readonly store: () => Pick<SessionStore, 'messagesWaitingIn'>,
    private readonly host: Host,
  ) {}

  /** What was sent has gone meanwhile, so nobody needs to hear that it waits. */
  stillGoes(noticeId: string, conversation: string): boolean {
    return (
      this.notices.get(noticeId) === conversation &&
      this.store().messagesWaitingIn(conversation).some(isRunnableHeldMessage)
    )
  }

  tell(conversation: string, why: string): void {
    const sent = new Map<string, string[]>()
    for (const row of this.store().messagesWaitingIn(conversation)) {
      const from = row.authorship.relayedFrom
      if (from === undefined || !isRunnableHeldMessage(row) || this.told.has(row.messageId))
        continue
      this.told.add(row.messageId)
      const sender = this.host.theOneInItsPlace(from)
      const words = previewOf(capped(row.text, PREVIEW_CAP)) ?? ''
      sent.set(sender, [...(sent.get(sender) ?? []), `“${words}”`])
    }
    for (const [sender, words] of sent) {
      const id = newQueuedMessageId()
      this.notices.set(id, conversation)
      const text =
        providerFailureDiagnosis(`Conversation ${this.host.named(conversation)}`, why, false) +
        `\n\nWhat you sent is kept and goes with the next message sent there: ${words.join(', ')}.`
      this.host.holdUntilItStarts(
        sender,
        text,
        { appNotice: 'a-provider-turn-failed', providerFailureHolder: conversation },
        'notice',
        (where: WhereHeldWordsWait) => {
          if (where === 'its-ledger')
            void this.host.wake(sender, () => this.stillGoes(id, conversation))
        },
        id,
      )
    }
  }
}
