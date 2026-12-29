import { inject, onScopeDispose, provide, shallowRef, watch, type InjectionKey } from 'vue'
import type { ClientSessionApi } from '../../../shared/client-session-api'
import type { PersonDocument } from '../../../shared/person-documents'
import { DOCUMENT_GONE } from '../lib/person-documents'

/**
 * The documents agents have shown the person, read once for the Files tab and the panel. Their
 * files are looked at on every read, so one that was deleted leaves both lists together.
 */
export function createPersonDocuments(options: {
  api: Pick<ClientSessionApi, 'documents' | 'openDocument' | 'revealResource'>
  workspace: () => string | null
  conversationName: (id: string) => string
  agentIn: (id: string) => string | null
}) {
  /** Null until the first answer. */
  const documents = shallowRef<readonly PersonDocument[] | null>(null)
  const failed = shallowRef(false)
  /** Why the last press opened nothing, for its row. */
  const refused = shallowRef<{ readonly id: string; readonly why: string } | null>(null)
  /** A file on a server that is being read for a press, which can take a while. */
  const opening = shallowRef<string | null>(null)
  let reads = 0
  let presses = 0

  async function refresh(): Promise<void> {
    if (options.workspace() === null) return
    const mine = ++reads
    try {
      const rows = await options.api.documents()
      if (mine !== reads) return
      documents.value = rows
      failed.value = false
      refused.value = null
    } catch {
      if (mine === reads) failed.value = true
    }
  }

  const find = (id: string): PersonDocument | null =>
    documents.value?.find((one) => one.id === id) ?? null

  /** Opens one the window has no preview of: a page in the browser, any other in its folder. */
  async function openOutside(one: PersonDocument): Promise<void> {
    const press = ++presses
    refused.value = null
    const did = await (
      one.opens === 'browser'
        ? options.api.openDocument({ id: one.id })
        : options.api.revealResource({ resourceId: one.id })
    ).catch(() => ({ ok: false, reason: 'failed' }) as const)
    if (did.ok || press !== presses) return
    refused.value = {
      id: one.id,
      why: did.reason === 'gone' ? DOCUMENT_GONE : "Couldn't open this file.",
    }
  }
  const again = (): void => void refresh()

  watch(
    options.workspace,
    () => {
      reads++
      documents.value = null
      failed.value = false
      again()
    },
    { immediate: true },
  )
  // A file may have been moved or deleted while the person was in another app.
  window.addEventListener('focus', again)
  onScopeDispose(() => {
    reads++
    window.removeEventListener('focus', again)
  })

  return {
    documents,
    failed,
    refresh,
    refused,
    opening,
    openOutside,
    find,
    /** The agent that last showed it, by name. */
    shownBy: (one: PersonDocument): string | null =>
      one.conversations[0] === undefined ? null : options.agentIn(one.conversations[0]),
    /** The conversation it was last shown in, as the lists name it. */
    from: (one: PersonDocument): string | null => {
      const id = one.conversations[0]
      // One that is not listed, as an archived one, has no name to say.
      return id === undefined || options.agentIn(id) === null ? null : options.conversationName(id)
    },
  }
}

export type PersonDocuments = ReturnType<typeof createPersonDocuments>
const DOCUMENTS: InjectionKey<PersonDocuments> = Symbol("the person's documents")
export const providePersonDocuments = (documents: PersonDocuments): void =>
  provide(DOCUMENTS, documents)
export const usePersonDocuments = (): PersonDocuments | null => inject(DOCUMENTS, null)
