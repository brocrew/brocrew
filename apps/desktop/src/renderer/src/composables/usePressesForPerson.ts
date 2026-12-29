import { PRESSES, type AskedOfWindow, type WindowDid } from '../../../shared/asked-of-window'
import type { ArchiveOutcome } from '../../../shared/conversation-archive'
import { dueReminderOf } from '../../../shared/scheduled-work-words'
import type { ResolveMessageLink } from '../lib/message-links'
import { conversationCalled, did, keepingTheKeyboard, not } from '../lib/window-did'
import { useScheduledWork } from './useScheduledWork'

type Press = Extract<AskedOfWindow, { kind: (typeof PRESSES)[number] }>

export const isAPress = (asked: AskedOfWindow): asked is Press =>
  PRESSES.some((press) => press === asked.kind)

/** What the window's own buttons do with a conversation. */
export interface ConversationPresses {
  archive(sessionId: string): Promise<ArchiveOutcome>
  restore(sessionId: string): Promise<ArchiveOutcome>
  /** False where the star was not changed. */
  star(sessionId: string, starred: boolean): Promise<boolean>
}

/** Does what the assistant is told to by the functions the person's own presses use. */
export function usePressesForPerson({
  resolveLink,
  archive,
  restore,
  star,
}: ConversationPresses & { resolveLink: ResolveMessageLink }): (
  asked: Press,
) => Promise<WindowDid> {
  const scheduled = useScheduledWork()
  const rowOf = (id: string) => scheduled.rows.value?.find((row) => row.id === id)

  async function cancel({ target, words }: Press): Promise<WindowDid> {
    if (dueReminderOf(target)) return not('That one is due already, so it is dismissed instead.')
    const row = rowOf(target)
    if (!(await scheduled.cancel(target, words)))
      return not('Nothing was cancelled: it is not coming up any more, or it failed.')
    return did(
      `Cancelled: ${row?.title ?? target}.${
        row?.reminderOccurrences.length ? ' What came due before stays until it is dismissed.' : ''
      }`,
    )
  }

  async function dismiss({ target }: Press): Promise<WindowDid> {
    const due = dueReminderOf(target)
    if (due === null)
      return not('That is not one due time of a reminder: its id has the time after @.')
    const row = rowOf(due.id)
    return (await scheduled.dismiss(due.id, due.dueAt))
      ? did(`Dismissed: ${row?.title ?? target}.`)
      : not('Nothing was dismissed: it is not due any more, or it failed.')
  }

  async function onConversation({ kind, target }: Press): Promise<WindowDid> {
    const found = await conversationCalled(resolveLink, target)
    if ('done' in found) return found
    if (!('sessionId' in found.opens)) return not('That is an agent, not a conversation.')
    const { sessionId } = found.opens
    const name = found.title ?? target
    if (kind === 'star' || kind === 'unstar')
      return (await star(sessionId, kind === 'star'))
        ? did(`${kind === 'star' ? 'Starred' : 'No longer starred'}: ${name}.`)
        : not(`The star of ${name} was not changed.`)
    const outcome = await keepingTheKeyboard(() =>
      (kind === 'archive' ? archive : restore)(sessionId),
    )
    if (!outcome.done) return not(outcome.refusal)
    const below = outcome.conversations.length - 1
    const helpers =
      below > 0 ? `, with ${String(below)} helper${below === 1 ? '' : 's'} below it` : ''
    return did(`${kind === 'archive' ? 'Archived' : 'Brought back'}: ${name}${helpers}.`)
  }

  return (asked) => {
    if (asked.kind === 'cancel-scheduled') return cancel(asked)
    if (asked.kind === 'dismiss-reminder') return dismiss(asked)
    return onConversation(asked)
  }
}
