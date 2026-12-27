import { defineComponent, h, type Component } from 'vue'
import {
  createPersonDocuments,
  providePersonDocuments,
  type PersonDocuments,
} from '../../src/renderer/src/composables/usePersonDocuments'
import type { ListedConversation } from '../../src/renderer/src/lib/conversation-list'
import type { DocumentNow, PersonDocument } from '../../src/shared/person-documents'

export const aDocument = (
  over: Partial<PersonDocument> & Pick<PersonDocument, 'id'>,
): PersonDocument => ({
  title: 'Website progress',
  about: null,
  name: 'progress.md',
  path: '/fictional/bakery/progress.md',
  form: 'markdown',
  opens: 'preview',
  // Changed again just after it was shown.
  updatedAt: Date.now() + 1_000,
  server: null,
  conversations: ['sess_1'],
  shownAt: Date.now(),
  ...over,
})

/** A conversation as the window lists it, called by its address and title. */
export const aListed = (sessionId: string, address: string, title: string): ListedConversation => ({
  sessionId,
  provider: 'claude',
  label: 'Ada',
  identity: 'ada',
  place: null,
  state: { is: 'idle' },
  named: null,
  called: { conversation: sessionId, address, title, author: null },
  inAnotherWindow: false,
  updatedAt: 0,
})

const LISTED = [
  aListed('sess_1', 'W1', 'Bakery website'),
  aListed('sess_2', 'W1.2', 'Weekend menu'),
]

/** A surface with the person's documents, as the window provides them. */
export function withDocuments(
  component: unknown,
  props: () => Record<string, unknown>,
  read: () => Promise<readonly PersonDocument[]>,
  listed: () => readonly ListedConversation[] | null = () => LISTED,
  now: (id: string) => Promise<DocumentNow> = async () => ({ ok: false, reason: 'gone', at: 0 }),
): { Host: Component; documents: () => PersonDocuments } {
  let documents!: PersonDocuments
  const Host = defineComponent({
    setup() {
      documents = createPersonDocuments({
        api: { documents: read, documentNow: ({ id }) => now(id) },
        workspace: () => '/fictional',
        conversationName: (id) => (id === 'sess_1' ? 'Bakery website' : 'Weekend menu'),
        agentIn: (id) => (id === 'sess_archived' ? null : id === 'sess_1' ? 'BroBot' : 'Ada'),
        listed,
      })
      providePersonDocuments(documents)
      return () => h(component as Component, props())
    },
  })
  return { Host, documents: () => documents }
}
