import { reactive, shallowReactive, toRaw } from 'vue'
import { cardDraftSlot, cardOfSlot, type SavedDraft } from '../../../shared/saved-drafts'

type Answers = Map<string, string | string[]>

/**
 * What the person has chosen and typed on question and to-do cards and not sent, by request. Kept
 * for the window, so a card holds it wherever it is drawn next, and saved among the unsent drafts,
 * so it survives a restart. A secret question's answers are never saved. Whether a request is over
 * is main's to say, at launch: a list that leaves one out does not.
 */
export function createCardDrafts() {
  const typed = shallowReactive(new Map<string, Answers>())
  const secrets = new Set<string>()
  /** The requests whose cards the person closed. */
  const closed = new Set<string>()
  const notes = reactive(new Map<string, string>())

  function typedAnswers(request: string, secret = false): Answers {
    if (secret) secrets.add(request)
    // Read past the tracking: a card asks while it computes, and may be the one to add the entry.
    const already = toRaw(typed).get(request)
    if (already) return already
    const answers: Answers = reactive(new Map())
    typed.set(request, answers)
    return answers
  }

  return {
    typedAnswers,
    todoNotes: notes,
    /** Whether the person has chosen or typed anything on a question's card. */
    answering(request: string): boolean {
      return [...(typed.get(request)?.values() ?? [])].some((value) => value.length > 0)
    },
    /** Whether the person has typed a note on a to-do's card. */
    noted: (request: string): boolean => (notes.get(request)?.trim() ?? '') !== '',
    /** Lets a request's words go, once its card is closed. */
    drop(request: string): void {
      closed.add(request)
      typed.delete(request)
      secrets.delete(request)
      notes.delete(request)
    },
    /** The slots of closed cards, which no save may write again. */
    closedSlots: (): string[] =>
      [...closed].flatMap((request) => [
        cardDraftSlot('answer', request),
        cardDraftSlot('note', request),
      ]),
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
      if (card.kind === 'note') {
        if (!notes.get(card.request)) notes.set(card.request, text)
      } else {
        // Filled in place: a card already on screen holds this map.
        const answers = typedAnswers(card.request)
        if (answers.size === 0)
          for (const [part, value] of savedAnswers(text) ?? []) answers.set(part, value)
      }
      return true
    },
    clear(): void {
      typed.clear()
      secrets.clear()
      closed.clear()
      notes.clear()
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
