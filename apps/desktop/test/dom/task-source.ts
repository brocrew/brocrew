import {
  readAllConversationTasks,
  readConversationTasks,
} from '../../src/main/runtime/conversation-tasks'
import type { TaskPageSource } from '../../src/renderer/src/composables/useConversationTaskPage'
import { useWhoCalledWhom } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { briefsOf } from '../../src/renderer/src/lib/piece-briefs'
import type { TranscriptState } from '../../src/renderer/src/lib/transcript'
import { theWorkAPersonGave } from '../../src/renderer/src/lib/working-together'
import type { WorkThatNamesIt } from '../../src/shared/piece-called'
import type { RowsUnread } from '../../src/shared/rows-unread'
import type { WhoCalledWhom } from '../../src/shared/who-called-whom'

type Store = Parameters<typeof readConversationTasks>[1] &
  Parameters<typeof readAllConversationTasks>[1]

/** Moves with every reading a test supplies, so a source made anew says the same number. */
let seen: unknown = null
let revision = 0

/**
 * The panel's tasks as the app reads them, by its own reader, over what a test put in
 * `screenFacts().reading`: so which task is current, and what is counted, is never a fixture's
 * choice. A read stays under way until the test supplies a reading for that conversation: here the
 * tasks and the names around them land together, where the app reads them apart.
 */
export function taskSource(about: {
  readonly named?: WorkThatNamesIt | null | undefined
  readonly state?: TranscriptState | undefined
}): TaskPageSource {
  const { reading } = useWhoCalledWhom()
  const root = theWorkAPersonGave(about.named)

  const storeOf = ({ workTakenIn: walk }: WhoCalledWhom): Store => {
    const briefs = about.state === undefined ? new Map<string, string>() : briefsOf(about.state)
    return {
      conversationBinding: () => ({}),
      workThisOneWasGiven: () => walk,
      piecesWithTheirWaits: (conversation: string, unread: RowsUnread) => {
        for (let at = 0; at < walk.rowsUnread; at++) unread.in(conversation)(at)
        for (let at = 0; at < (walk.ledgersSkipped ?? 0); at++)
          unread.in(`skipped-${String(at)}`)('the-whole-ledger')
        return walk.rows.map((row) => ({
          ...row,
          giver: row.from,
          brief: briefs.get(row.label) ?? '',
          statusLine: null,
        }))
      },
      rootOf: () =>
        root === null ? null : { piece: 'work_root', label: root.label, brief: '', createdAt: 0 },
      turnBlockRootLines: () => ({ title: root?.title ?? null, statusLine: null }),
      rootDoneCondition: () => root?.definitionOfDone ?? null,
      newestOfType: () => null,
    } as unknown as Store
  }
  const answer = async <Result>(
    conversation: string,
    read: (store: Store) => Result,
  ): Promise<Result> => {
    const held = reading.value
    if (held?.conversation !== conversation) return new Promise<never>(() => {})
    return read(storeOf(held.read))
  }

  return {
    read: (input) => answer(input.sessionId, (store) => readConversationTasks(input, store)),
    readAll: (input) => answer(input.sessionId, (store) => readAllConversationTasks(input, store)),
    get revision() {
      if (reading.value !== seen) {
        seen = reading.value
        revision += 1
      }
      return revision
    },
  }
}

/** The reads of a conversation whose one task is the work a person gave it. */
export function allTasksOf(root: WorkThatNamesIt): TaskPageSource {
  return {
    read: async () => ({ ok: false, reason: 'unknown-conversation' }),
    readAll: async ({ sessionId, filter }) => {
      const shown = filter === 'all' || filter === 'open'
      return {
        ok: true,
        conversation: sessionId,
        root: shown ? root : null,
        tasks: [],
        counts: { all: 1, active: 0, open: 1, closed: 0 },
        matched: Number(shown),
        newestOpenMatch: null,
        next: null,
        rowsUnread: 0,
        ledgersSkipped: 0,
      }
    },
    revision: 0,
  }
}
