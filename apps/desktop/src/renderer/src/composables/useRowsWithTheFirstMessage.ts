import { computed, onUnmounted, shallowRef, watch, type ComputedRef } from 'vue'
import type { ConversationPaneProps } from '../lib/conversation-pane-props'
import type { FirstMessage } from '../lib/drafts'
import type { TranscriptItem } from '../lib/transcript'

/**
 * A conversation's rows, with what a start page sent here until the provider has taken it and it
 * is on the record.
 */
export function useRowsWithTheFirstMessage(
  props: Pick<ConversationPaneProps, 'firstMessage' | 'record'>,
  replacedNotice: () => string | null,
): ComputedRef<TranscriptItem[]> {
  /** The first message once taken: its own row travels separately and can arrive a moment later. */
  const justTaken = shallowRef<FirstMessage>()
  let itsRowIsDue = 0
  watch(
    () => [props.firstMessage, props.record.sessionId] as const,
    ([now, here], [before, there]) => {
      justTaken.value = now || here !== there ? undefined : before
      window.clearTimeout(itsRowIsDue)
      itsRowIsDue = window.setTimeout(() => (justTaken.value = undefined), 1_000)
    },
  )
  onUnmounted(() => window.clearTimeout(itsRowIsDue))

  return computed<TranscriptItem[]>(() => {
    const { items: transcriptRows } = props.record.transcript
    const replaced = replacedNotice()
    const items =
      replaced === null ? transcriptRows : transcriptRows.filter(({ id }) => id !== replaced)
    const first = props.firstMessage ?? justTaken.value
    if (
      !first ||
      props.record.error ||
      items.some(({ kind }) => kind === 'user' || kind === 'queued')
    )
      return items
    const { text, attached: attachments, at } = first
    return [
      ...items,
      { kind: 'queued', id: 'first_message', text, attachments, at, outcome: null, sending: true },
    ]
  })
}
