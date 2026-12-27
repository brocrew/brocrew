import type { DocumentShownEvent } from '../../../../shared/person-documents'
import type { AssistantItem } from '../transcript-message-contracts'
import type { TranscriptState } from '../transcript-state-contracts'
import { withShown } from '../shown-files'
import { itemById, nextId } from './items'

/** What is shown and said from here on belongs to another answer. */
export function endAnswer(state: TranscriptState): void {
  state.answer = { id: null, shown: [] }
}

/** Adds words of the agent's. The files shown in this answer so far move on under them. */
export function addWords(state: TranscriptState, item: AssistantItem): void {
  const { id, shown } = state.answer
  if (shown.length > 0) {
    const before = itemById(state, id ?? undefined)
    if (before?.kind === 'assistant') {
      delete before.shown
      if (before.text === '' && before.questions === undefined)
        state.items.splice(state.items.indexOf(before), 1)
    }
    item.shown = shown
  }
  state.items.push(item)
  state.answer.id = item.id
}

/** Earlier versions wrote down that a page goes to the browser; it has its preview here now. */
const asItOpensNow = (event: DocumentShownEvent): DocumentShownEvent =>
  event.document !== null && event.opens === 'browser' ? { ...event, opens: 'preview' } : event

/** Puts a file under the newest words of the answer, or alone until there are some. */
export function showFile(state: TranscriptState, event: DocumentShownEvent): void {
  const shown = withShown(state.answer.shown, asItOpensNow(event))
  state.answer.shown = shown
  const words = itemById(state, state.answer.id ?? undefined)
  if (words?.kind === 'assistant') words.shown = shown
  else
    addWords(state, {
      kind: 'assistant',
      id: nextId(state, 'assistant'),
      text: '',
      streaming: false,
    })
}
