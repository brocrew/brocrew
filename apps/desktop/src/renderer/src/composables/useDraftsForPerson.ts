import { nextTick, onScopeDispose, watch } from 'vue'
import {
  DRAFT_PRESSES,
  NOT_SENT_YET,
  type AskedOfWindow,
  type WindowDid,
} from '../../../shared/asked-of-window'
import {
  conversationOfSlot,
  takenOutDraftSlot,
  writtenDraftSlot,
} from '../../../shared/saved-drafts'
import { draftSlot, type DraftBook } from '../lib/drafts'
import { did, not } from '../lib/window-did'

type Drafted = Extract<AskedOfWindow, { kind: 'draft' | (typeof DRAFT_PRESSES)[number] }>
interface Conversation {
  readonly sessionId: string
  readonly name: string
}

export const isADraft = (asked: AskedOfWindow): asked is Drafted =>
  asked.kind === 'draft' || DRAFT_PRESSES.some((press) => press === asked.kind)

const APART = '\n\n'

/** A box without these words, and where a caret stands then; null where they don't stand there so. */
function without(text: string, words: string) {
  const at = text.lastIndexOf(words)
  if (at === -1) return null
  const [above, below] = [text.slice(0, at), text.slice(at + words.length)]
  if (above !== '' && !above.endsWith(APART)) return null
  if (below !== '' && !below.startsWith(APART)) return null
  // The blank line that parted them goes too.
  const from = above === '' ? 0 : at - APART.length
  const until = at + words.length + (above === '' && below !== '' ? APART.length : 0)
  return {
    rest: text.slice(0, from) + text.slice(until),
    caret: (was: number): number => (was <= from ? was : Math.max(from, was - (until - from))),
  }
}

/**
 * Puts the assistant's words into a conversation's message box, where the person reads and changes
 * them before they go. What the person wrote there is never touched: these words stand below it, and
 * only they are taken out again. The person may be writing in that very box meanwhile.
 */
export function useDraftsForPerson({
  drafts,
  find,
  boxInUse,
  show,
  send,
}: {
  drafts: DraftBook
  /** The conversation called this, or why there is none. */
  find: (target: string) => Promise<Conversation | WindowDid>
  /** Its message box, where the person is writing in it now. */
  boxInUse: (sessionId: string) => HTMLTextAreaElement | null
  /** Opens it with its message box; answers why it could not be. */
  show: (target: string, sessionId: string) => Promise<WindowDid | null>
  /** Sends these words as the assistant passes on any; answers what became of them. */
  send: (to: Conversation, words: string, by: string) => Promise<WindowDid>
}): (asked: Drafted) => Promise<WindowDid> {
  // Which words are the assistant's is kept with the drafts, so that a quit forgets neither.
  // A box that has just emptied was sent or cleared, and what comes next is the person's own.
  watch(
    () => drafts.keys(),
    (filled, before) => {
      for (const slot of before) {
        const id = conversationOfSlot(slot)
        if (id && slot === draftSlot(id) && !filled.includes(slot))
          drafts.write(writtenDraftSlot(id), '')
      }
    },
    { flush: 'sync' },
  )

  /** The box in which a letter is still being put together, as one with its accent is. */
  let lettersIn: EventTarget | null = null
  const noteLetters = ({ type, target }: Event): void => {
    lettersIn = type === 'compositionstart' ? target : null
  }
  const LETTERS = ['compositionstart', 'compositionend'] as const
  for (const type of LETTERS) window.addEventListener(type, noteLetters, true)
  onScopeDispose(() => {
    for (const type of LETTERS) window.removeEventListener(type, noteLetters, true)
  }, true)
  /** Until its letter is written, a box keeps its own words over any others. */
  async function letterIsWritten(sessionId: string): Promise<void> {
    const box = boxInUse(sessionId)
    if (box !== null && box === lettersIn)
      await new Promise((done) => box.addEventListener('compositionend', done, { once: true }))
  }

  /** Changes the box around the person's hand: their caret stays where they are writing. */
  async function change(
    sessionId: string,
    text: string,
    caret: (was: number) => number,
  ): Promise<void> {
    const box = boxInUse(sessionId)
    const [from, until] = [box?.selectionStart ?? 0, box?.selectionEnd ?? 0]
    const slot = draftSlot(sessionId)
    drafts.write(slot, text)
    await nextTick()
    // It holds something else where the person's own message was on its way and left it.
    if (drafts.read(slot) === text) box?.setSelectionRange(caret(from), caret(until))
  }

  async function put(target: string, words: string): Promise<WindowDid> {
    const found = await find(target)
    if ('done' in found) return found
    const { sessionId, name } = found
    const why = await show(target, sessionId)
    if (why !== null) return why
    await letterIsWritten(sessionId)
    const slot = draftSlot(sessionId)
    const now = drafts.read(slot)
    const before = drafts.read(writtenDraftSlot(sessionId))
    const { rest, caret } = (before === '' ? null : without(now, before)) ?? {
      rest: now,
      caret: (was: number) => was,
    }
    await change(sessionId, rest === '' ? words : rest + APART + words, caret)
    const theirs = without(drafts.read(slot), words)?.rest ?? ''
    drafts.write(writtenDraftSlot(sessionId), words)
    drafts.write(takenOutDraftSlot(sessionId), '')
    return did(
      `${NOT_SENT_YET}it stands in the message box of ${name}.${
        theirs.trim() === '' ? '' : ' What the person had written there stands above it.'
      }`,
    )
  }

  const notMine = (name: string): WindowDid =>
    not(`Nothing you wrote is known to stand unsent in ${name}.`)

  async function takeOut(target: string): Promise<WindowDid> {
    const found = await find(target)
    if ('done' in found) return found
    await letterIsWritten(found.sessionId)
    const mine = drafts.read(writtenDraftSlot(found.sessionId))
    const now = drafts.read(draftSlot(found.sessionId))
    // An older version of the app may have emptied the box since, and doesn't know of these words.
    if (mine === '' || now === '') return notMine(found.name)
    const left = without(now, mine)
    if (left === null)
      return not(`The person changed it, so it still stands in the message box of ${found.name}.`)
    await change(found.sessionId, left.rest, left.caret)
    drafts.write(writtenDraftSlot(found.sessionId), '')
    drafts.write(takenOutDraftSlot(found.sessionId), mine)
    return did(`Taken out of the message box of ${found.name}, not sent.`)
  }

  async function bringBack(target: string): Promise<WindowDid> {
    const found = await find(target)
    if ('done' in found) return found
    const words = drafts.read(takenOutDraftSlot(found.sessionId))
    if (words === '') return not(`Nothing was taken out of ${found.name}.`)
    return put(target, words)
  }

  async function sendIt(target: string, by: string): Promise<WindowDid> {
    const found = await find(target)
    if ('done' in found) return found
    await letterIsWritten(found.sessionId)
    const slot = draftSlot(found.sessionId)
    const mine = drafts.read(writtenDraftSlot(found.sessionId))
    const words = drafts.read(slot)
    if (drafts.paths.read(slot).length > 0 || drafts.paths.recorded().includes(slot)) {
      await show(target, found.sessionId)
      return not(
        `Not sent: a file or a recording stands there too. They press Send in ${found.name} themselves.`,
      )
    }
    if (words.trim() === '') return notMine(found.name)
    if (drafts.awaitingSend(slot))
      return not(`Not sent: another message to ${found.name} is still on its way.`)
    let became = not('It was not sent.')
    await drafts.send(
      slot,
      async () => {
        became = await send(found, words, by)
        return became.done
      },
      true,
    )
    if (!became.done) {
      // The words stand there again, and the assistant's are still its own.
      drafts.write(writtenDraftSlot(found.sessionId), mine)
      return became
    }
    // It would tell the person which words went.
    if (mine === '') return did(`${became.says} This stood there: “${words}”`)
    const theirs = without(words, mine)?.rest
    if (theirs === undefined) return did(`${became.says} The person had changed it to: “${words}”`)
    if (theirs.trim() === '') return became
    return did(`${became.says} The person’s own words go with it: “${theirs}”`)
  }

  return (asked) => {
    if (asked.kind === 'draft') return put(asked.target, asked.words)
    if (asked.kind === 'take-out-draft') return takeOut(asked.target)
    if (asked.kind === 'bring-back-draft') return bringBack(asked.target)
    return sendIt(asked.target, asked.by)
  }
}
