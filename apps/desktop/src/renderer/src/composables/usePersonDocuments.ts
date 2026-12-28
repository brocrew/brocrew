import {
  computed,
  inject,
  onScopeDispose,
  provide,
  shallowRef,
  watch,
  type InjectionKey,
} from 'vue'
import type { ClientSessionApi } from '../../../shared/client-session-api'
import type { PersonDocument } from '../../../shared/person-documents'
import type { ListedConversation } from '../lib/conversation-list'
import { addressedTitle } from '../lib/conversation-row-view'
import { fileKind } from '../lib/shown-files'
import { useFilesAttention } from './useFilesAttention'
import { usePersistentChoice } from './usePersistentToggle'

/** The orders a person can choose for their files; as read, the last changed stands first. */
export const FILE_ORDERS = { changed: 'Last changed', name: 'Name', kind: 'Kind' } as const
export type FileOrder = keyof typeof FILE_ORDERS

/** A conversation files were shown in, by its address and title. */
export interface ConversationWithFiles {
  readonly id: string
  readonly name: string
}

/**
 * The documents agents have shown the person, read once for the Files tab and the panel. Their
 * files are looked at on every read, so one that was deleted leaves both lists together.
 */
export function createPersonDocuments(options: {
  api: Pick<ClientSessionApi, 'documents' | 'documentNow'>
  workspace: () => string | null
  conversationName: (id: string) => string
  agentIn: (id: string) => string | null
  /** Those the window lists, the last active first; an archived one is not among them. */
  listed: () => readonly ListedConversation[] | null
}) {
  const attention = useFilesAttention(options.workspace)
  /** Null until the first answer. */
  const read = shallowRef<readonly PersonDocument[] | null>(null)
  const order = usePersistentChoice<FileOrder>(
    'brobot2.filesOrder',
    'changed',
    (one): one is FileOrder => typeof one === 'string' && Object.hasOwn(FILE_ORDERS, one),
  )
  const documents = computed(() => {
    if (read.value === null || order.value === 'changed') return read.value
    const says = (one: PersonDocument): string =>
      order.value === 'name' ? one.title : fileKind(one).word
    return [...read.value].sort((one, other) =>
      says(one).localeCompare(says(other), undefined, { numeric: true }),
    )
  })
  const failed = shallowRef(false)
  let reads = 0

  async function refresh(): Promise<void> {
    if (options.workspace() === null) return
    const mine = ++reads
    try {
      const rows = await options.api.documents()
      if (mine !== reads) return
      read.value = rows
      failed.value = false
    } catch {
      if (mine === reads) failed.value = true
    }
  }

  const again = (): void => void refresh()

  watch(
    options.workspace,
    () => {
      reads++
      read.value = null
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

  const named = (one: ListedConversation): string => addressedTitle(one, one.called)

  // One that is not listed, as an archived one, has no name to say.
  const conversationTitle = (id: string): string | null =>
    options.agentIn(id) === null ? null : options.conversationName(id)

  return {
    documents,
    order,
    failed,
    refresh,
    attention,
    /** How one that is open stands now. */
    now: (id: string) => options.api.documentNow({ id }),
    /** What was shown in one conversation; null until the first answer. */
    shownIn: (conversation: string): readonly PersonDocument[] | null =>
      documents.value?.filter((one) => one.conversations.includes(conversation)) ?? null,
    /** Every listed conversation with files, the last active first. */
    conversations(): readonly ConversationWithFiles[] {
      const having = new Set(documents.value?.flatMap((one) => one.conversations))
      return (options.listed() ?? [])
        .filter((one) => having.has(one.sessionId))
        .map((one) => ({ id: one.sessionId, name: named(one) }))
    },
    /** A listed conversation by its address and title; null for one that is not listed. */
    addressed(conversation: string): string | null {
      const one = options.listed()?.find((row) => row.sessionId === conversation)
      return one === undefined ? null : named(one)
    },
    /** The agent that last showed it, by name. */
    shownBy: (one: PersonDocument): string | null =>
      one.conversations[0] === undefined ? null : options.agentIn(one.conversations[0]),
    conversationTitle,
    /** The conversation it was last shown in, as the lists name it. */
    from: (one: PersonDocument): string | null => {
      const id = one.conversations[0]
      return id === undefined ? null : conversationTitle(id)
    },
  }
}

export type PersonDocuments = ReturnType<typeof createPersonDocuments>
const DOCUMENTS: InjectionKey<PersonDocuments> = Symbol("the person's documents")
export const providePersonDocuments = (documents: PersonDocuments): void =>
  provide(DOCUMENTS, documents)
export const usePersonDocuments = (): PersonDocuments | null => inject(DOCUMENTS, null)
