import { computed, reactive } from 'vue'
import type { EndedUnanswered } from '../../../shared/persons-questions-read'
import type { createCardDrafts } from './card-drafts'
import type { TodoCard } from './persons-queue-contract'
import type { PersonsQueueRow } from './persons-queue-rows'
import { agoWords } from './clock'
import { TODO_ENDED, TODO_WITHDRAWN, type TodoRow } from './work-waits'

type Ended<Row> = { readonly row: Row; readonly ending: EndedUnanswered }

/** `kept` put among `rows`, each before the first row that began after it. */
function among<Row>(
  rows: readonly Row[],
  kept: readonly Row[],
  beganAt: (row: Row) => number | null,
): Row[] {
  const merged = [...rows]
  for (const row of kept) {
    const since = beganAt(row) ?? Infinity
    const later = merged.findIndex((one) => (beganAt(one) ?? Infinity) > since)
    merged.splice(later < 0 ? merged.length : later, 0, row)
  }
  return merged
}

/**
 * The questions and to-dos that ended unanswered while the person's words were on their cards. Each
 * stays, with those words, until the person closes it. None is counted: no list names it.
 */
export function createEndedCards(drafts: ReturnType<typeof createCardDrafts>) {
  // The last row each card the person has typed on was drawn from, by request: a short read can
  // leave it out before a later one says how it ended.
  const lastQuestions = new Map<string, PersonsQueueRow>()
  const lastTodos = new Map<string, TodoRow>()
  const questions = reactive(new Map<string, Ended<PersonsQueueRow>>())
  const todos = reactive(new Map<string, Ended<TodoRow>>())

  return {
    /** To be called with the rows on screen, before a new look replaces them. */
    remember(rows: readonly PersonsQueueRow[], todoRows: readonly TodoRow[]): void {
      for (const row of rows)
        if (row.question && drafts.answering(row.requestId)) lastQuestions.set(row.requestId, row)
      for (const row of todoRows) if (drafts.noted(row.key)) lastTodos.set(row.key, row)
    },
    end(endings: readonly { readonly requestId: string; readonly ending: EndedUnanswered }[]) {
      for (const { requestId, ending } of endings) {
        const question = lastQuestions.get(requestId)
        if (question && drafts.answering(requestId))
          questions.set(requestId, {
            row: { ...question, answers: [], limit: null, noAnswerHere: null },
            ending,
          })
        const todo = lastTodos.get(requestId)
        if (todo && drafts.noted(requestId)) todos.set(requestId, { row: todo, ending })
      }
    },
    /** `rows` itself while no question is kept: one list for every card to draw from. */
    questionRows(rows: readonly PersonsQueueRow[], now: number): readonly PersonsQueueRow[] {
      if (questions.size === 0) return rows
      const kept = [...questions.values()].map(({ row }) => ({
        ...row,
        since: row.blockedSince === null ? null : agoWords(row.blockedSince, now),
      }))
      return among(rows, kept, (row) => row.blockedSince)
    },
    /** How each kept question ended, by its row's key. */
    questionEndings: computed(
      () => new Map([...questions.values()].map(({ row, ending }) => [row.key, ending])),
    ),
    todoCards(cards: readonly TodoCard[], now: number): readonly TodoCard[] {
      if (todos.size === 0) return cards
      const kept = [...todos.values()].map(({ row, ending }): TodoCard => ({
        row: { ...row, when: agoWords(row.at, now) },
        listed: false,
        pending: false,
        said: ending === 'withdrawn' ? TODO_WITHDRAWN : TODO_ENDED,
        taken: false,
        ended: true,
      }))
      return among(
        cards.filter((card) => !todos.has(card.row.key)),
        kept,
        (card) => card.row.at,
      )
    },
    close(request: string): void {
      questions.delete(request)
      todos.delete(request)
      lastQuestions.delete(request)
      lastTodos.delete(request)
      drafts.drop(request)
    },
    clear(): void {
      questions.clear()
      todos.clear()
      lastQuestions.clear()
      lastTodos.clear()
    },
  }
}
