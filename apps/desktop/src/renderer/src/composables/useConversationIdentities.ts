import { ref, watch, watchEffect, type Ref } from 'vue'
import {
  CONVERSATION_IDENTITY_BATCH_SIZE,
  type ConversationIdentity,
  type ConversationIdentityBatchInput,
} from '../../../shared/conversation-title'
import type { RuntimeBridge } from '../../../shared/runtime-ipc'
import { appClosing } from '../lib/app-closing'

export type ReadConversationIdentities = (
  input: ConversationIdentityBatchInput,
) => Promise<readonly ConversationIdentity[]>

/**
 * Each listed conversation's own identity (address and title), read in batches and read again when
 * the revision moves. The rail and the Started here cards draw their titles from this.
 */
export function useConversationIdentities(
  ids: Readonly<Ref<readonly string[]>>,
  reader: () => ReadConversationIdentities | null | undefined,
  revisionOf: () => number | undefined,
  workspacePath: () => string | undefined = () => undefined,
) {
  const identities = ref(new Map<string, ConversationIdentity | null>())
  let acceptedIdentityRevision: number | undefined
  watch(
    [() => ids.value, workspacePath, revisionOf],
    async ([ids_, workspace, revision], [, previousWorkspace], invalidate) => {
      if (workspace !== previousWorkspace) identities.value = new Map()
      const read = reader()
      if (!read) return
      let current = true
      invalidate(() => (current = false))
      const before = identities.value
      const unread =
        revision !== acceptedIdentityRevision ? ids_ : ids_.filter((id) => !before.has(id))
      const batches: ConversationIdentityBatchInput[] = []
      for (let i = 0; i < unread.length; i += CONVERSATION_IDENTITY_BATCH_SIZE) {
        const sessionIds = unread.slice(i, i + CONVERSATION_IDENTITY_BATCH_SIZE)
        batches.push({ sessionIds })
      }
      // Each batch applies on its own: one that fails leaves the others' titles in place.
      const merged = new Map<string, ConversationIdentity | null>()
      for (const id of ids_) if (before.has(id)) merged.set(id, before.get(id) ?? null)
      let applied = false
      let failed = false
      await Promise.all(
        batches.map(async (batch) => {
          let answer: Awaited<ReturnType<typeof read>>
          try {
            answer = await read(batch)
          } catch {
            // Keep the last identities for these rows when a read fails.
            failed = true
            return
          }
          if (!current) return
          for (const id of batch.sessionIds) merged.set(id, null)
          for (const item of answer) {
            if (batch.sessionIds.includes(item.conversation)) merged.set(item.conversation, item)
          }
          applied = true
          identities.value = new Map(merged)
        }),
      )
      // A revision counts as read only when every batch answered, so a failed batch is asked again.
      if (current && applied && !failed) acceptedIdentityRevision = revision
    },
    { immediate: true },
  )

  return identities
}

/** Hands the cards the screen's title read, and the revision at which to read again. */
export function publishTitles(
  facts: {
    update(changes: {
      readIdentities?: ReadConversationIdentities
      identityRevision?: number
    }): void
  },
  runtime: () => Pick<RuntimeBridge, 'readConversationIdentities'>,
  revisions: readonly Readonly<Ref<number>>[],
): void {
  facts.update({
    readIdentities: (input) =>
      appClosing.value ? Promise.resolve([]) : runtime().readConversationIdentities(input),
  })
  watchEffect(() => {
    facts.update({ identityRevision: revisions.reduce((sum, one) => sum + one.value, 0) })
  })
}
