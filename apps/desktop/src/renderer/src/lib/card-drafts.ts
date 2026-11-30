import { reactive, shallowReactive, toRaw } from 'vue'
import { cardDraftSlot, cardOfSlot, type SavedDraft } from '../../../shared/saved-drafts'

type Answers = Map<string, string | string[]>

/**
 * What the person has chosen and typed on question and to-do cards and not sent, by request. Kept
 * for the window, so a card holds it wherever it is drawn next, and saved among the unsent drafts,
 * so it survives a restart. A secret question's answers are never saved.
 */
export function createCardDrafts() {
  const typed = shallowReactive(new Map<string, Answers>())
  const secrets = new Set<string>()
  const notes = reactive(new Map<string, string>())
  /** Requests a whole read has listed, or that came back from disk: absent from one now, they are over. */
  const asked = new Set<string>()

  return {
    typedAnswers(request: string, secret = false): Answers {
      if (secret) secrets.add(request)
      // Read past the tracking: a card asks while it computes, and may be the one to add the entry.
      const already = toRaw(typed).get(request)
      if (already) return already
      const answers: Answers = reactive(new Map())
      typed.set(request, answers)
      return answers
    },
    todoNotes: notes,
    unsent(): SavedDraft[] {
      const saved: SavedDraft[] = []
      for (const [request, answers] of typed) {
        if (answers.size === 0 || secrets.has(request)) continue
        const text = JSON.stringify([...answers])
        saved.push({ slot: cardDraftSlot('answer', request), text, attached: [] })
      }
      for (const [request, text] of notes) {
        if (text !== '') saved.push({ slot: cardDraftSlot('note', request), text, attached: [] })
      }
      return saved
    },
    /** Takes a saved slot back if it is a card's. What was typed since is kept. */
    restore(slot: string, text: string): boolean {
      const card = cardOfSlot(slot)
      if (card === null) return false
      asked.add(card.request)
      if (card.kind === 'note') {
        if (!notes.has(card.request)) notes.set(card.request, text)
      } else if (!typed.has(card.request)) {
        const answers = savedAnswers(text)
        if (answers !== null) typed.set(card.request, reactive(new Map(answers)))
      }
      return true
    },
    /** The requests a read with nothing missing lists as open. */
    wholeRead(open: ReadonlySet<string>): void {
      for (const request of asked) {
        if (open.has(request)) continue
        typed.delete(request)
        notes.delete(request)
        asked.delete(request)
      }
      for (const request of open) asked.add(request)
    },
    clear(): void {
      typed.clear()
      secrets.clear()
      notes.clear()
      asked.clear()
    },
  }
}

/** A saved card's answers, or `null` for text this build cannot read. */
function savedAnswers(text: string): [string, string | string[]][] | null {
  let read: unknown
  try {
    read = JSON.parse(text)
  } catch {
    return null
  }
  const isWords = (value: unknown): boolean => typeof value === 'string'
  const isEntry = (entry: unknown): entry is [string, string | string[]] =>
    Array.isArray(entry) &&
    entry.length === 2 &&
    isWords(entry[0]) &&
    (isWords(entry[1]) || (Array.isArray(entry[1]) && entry[1].every(isWords)))
  return Array.isArray(read) && read.every(isEntry) ? read : null
}
