import { nextTick, watch } from 'vue'
import {
  DRAFT_PRESSES,
  NOT_SENT_YET,
  type AskedOfWindow,
  type WindowDid,
} from '../../../shared/asked-of-window'
import { draftSlot, type DraftBook } from '../lib/drafts'
import { did, not } from '../lib/window-did'

type Drafted = Extract<AskedOfWindow, { kind: 'draft' | (typeof DRAFT_PRESSES)[number] }>
interface Conversation {
  readonly sessionId: string
  readonly name: string
}

export const isADraft = (asked: AskedOfWindow): asked is Drafted =>
  asked.kind === 'draft' || DRAFT_PRESSES.some((press) => press === asked.kind)

/** Words the assistant put into a message box. */
interface Written {
  readonly words: string
  /** Nothing of the person's stood there as they came, so what stands there since is about them. */
  readonly alone: boolean
}

const APART = '\n\n'

/** What the box holds without these words, or null where they don't stand there as they were. */
function without(text: string, words: string): string | null {
  const at = text.lastIndexOf(words)
  if (at === -1) return null
  const [above, below] = [text.slice(0, at), text.slice(at + words.length)]
  if (above !== '' && !above.endsWith(APART)) return null
  if (below !== '' && !below.startsWith(APART)) return null
  return above === '' ? below.slice(APART.length) : above.slice(0, -APART.length) + below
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
  const written = new Map<string, Written>()
  const takenOut = new Map<string, string>()
  // An empty box was sent or cleared, and what comes next is the person's own.
  watch(
    () => drafts.keys(),
    (filled) => {
      for (const slot of written.keys()) if (!filled.includes(slot)) written.delete(slot)
    },
    { flush: 'sync' },
  )

  /** Changes the box around the person's hand: their caret stays where they are writing. */
  async function change(sessionId: string, to: (now: string) => string): Promise<void> {
    const slot = draftSlot(sessionId)
    const next = to(drafts.read(slot))
    const box = boxInUse(sessionId)
    const [from, until] = [box?.selectionStart ?? 0, box?.selectionEnd ?? 0]
    drafts.write(slot, next)
    await nextTick()
    if (box === null || !box.isConnected) return
    if (box.value === next) return box.setSelectionRange(from, until)
    // A letter with its accent is still being put together there, and the box takes its own words
    // over these. They come once it is written.
    await new Promise((done) => box.addEventListener('compositionend', done, { once: true }))
    await nextTick()
    if (box.isConnected) await change(sessionId, to)
  }

  async function put(target: string, words: string): Promise<WindowDid> {
    const found = await find(target)
    if ('done' in found) return found
    const { sessionId, name } = found
    const why = await show(target, sessionId)
    if (why !== null) return why
    const slot = draftSlot(sessionId)
    const before = written.get(slot)
    await change(sessionId, (now) => {
      const theirs = (before && without(now, before.words)) ?? now
      return theirs === '' ? words : theirs + APART + words
    })
    const theirs = without(drafts.read(slot), words) ?? ''
    written.set(slot, { words, alone: theirs.trim() === '' })
    takenOut.delete(slot)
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
    const slot = draftSlot(found.sessionId)
    const mine = written.get(slot)
    if (mine === undefined) return notMine(found.name)
    if (without(drafts.read(slot), mine.words) === null)
      return not(`The person changed it, so it still stands in the message box of ${found.name}.`)
    await change(found.sessionId, (now) => without(now, mine.words) ?? now)
    written.delete(slot)
    takenOut.set(slot, mine.words)
    return did(`Taken out of the message box of ${found.name}, not sent.`)
  }

  async function bringBack(target: string): Promise<WindowDid> {
    const found = await find(target)
    if ('done' in found) return found
    const words = takenOut.get(draftSlot(found.sessionId))
    if (words === undefined) return not(`Nothing was taken out of ${found.name}.`)
    return put(target, words)
  }

  async function sendIt(target: string, by: string): Promise<WindowDid> {
    const found = await find(target)
    if ('done' in found) return found
    const slot = draftSlot(found.sessionId)
    const mine = written.get(slot)
    if (mine === undefined) return notMine(found.name)
    const more = drafts.paths.read(slot).length > 0 || drafts.paths.recorded().includes(slot)
    if (!mine.alone || more) {
      await show(target, found.sessionId)
      return not(
        `Not sent: ${more ? 'a file or a recording' : 'something the person wrote'} stands there too. They press Send in ${found.name} themselves.`,
      )
    }
    if (drafts.awaitingSend(slot))
      return not(`Not sent: another message to ${found.name} is still on its way.`)
    let became = not('It was not sent.')
    const words = drafts.read(slot)
    await drafts.send(
      slot,
      async () => {
        became = await send(found, words, by)
        return became.done
      },
      true,
    )
    // What it wrote is not what went, and it would tell the person so.
    return became.done && words !== mine.words
      ? did(`${became.says} The person had changed it to: “${words}”`)
      : became
  }

  return (asked) => {
    if (asked.kind === 'draft') return put(asked.target, asked.words)
    if (asked.kind === 'take-out-draft') return takeOut(asked.target)
    if (asked.kind === 'bring-back-draft') return bringBack(asked.target)
    return sendIt(asked.target, asked.by)
  }
}
