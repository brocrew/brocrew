import { mailboxOf, type MailboxEntry } from '../../src/shared/mailbox'

/**
 * ⚑ **The slots nothing has ended** — the derived form of *"what is this conversation still holding"*.
 *
 * ⛔ **Derived from {@link mailboxOf} rather than from a second walk**, so the two can never
 * disagree about what an ending is.
 */
export function stillHeld(entries: Parameters<typeof mailboxOf>[0]): readonly MailboxEntry[] {
  return mailboxOf(entries).filter((one) => one.ending === null)
}
