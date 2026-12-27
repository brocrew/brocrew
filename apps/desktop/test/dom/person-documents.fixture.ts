import { defineComponent, h, type Component } from 'vue'
import {
  createPersonDocuments,
  providePersonDocuments,
  type PersonDocuments,
} from '../../src/renderer/src/composables/usePersonDocuments'
import type { ClientSessionApi } from '../../src/shared/client-session-api'
import type { PersonDocument } from '../../src/shared/person-documents'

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

/** A surface with the person's documents, as the window provides them. */
export function withDocuments(
  component: unknown,
  props: () => Record<string, unknown>,
  read: () => Promise<readonly PersonDocument[]>,
  opening: Partial<Pick<ClientSessionApi, 'openDocument' | 'revealResource'>> = {},
): { Host: Component; documents: () => PersonDocuments } {
  let documents!: PersonDocuments
  const Host = defineComponent({
    setup() {
      documents = createPersonDocuments({
        api: {
          documents: read,
          openDocument: async () => ({ ok: true }),
          revealResource: async () => ({ ok: true }),
          ...opening,
        },
        workspace: () => '/fictional',
        conversationName: (id) => (id === 'sess_1' ? 'Bakery website' : 'Weekend menu'),
        agentIn: (id) => (id === 'sess_archived' ? null : id === 'sess_1' ? 'BroBot' : 'Ada'),
      })
      providePersonDocuments(documents)
      return () => h(component as Component, props())
    },
  })
  return { Host, documents: () => documents }
}
