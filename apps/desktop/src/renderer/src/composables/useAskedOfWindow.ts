import { nextTick, type Ref } from 'vue'
import { leaveEverySheet } from '../components/OverlayHost.vue'
import { linkFailureReason, type ResolveMessageLink } from '../lib/message-links'
import { answeredHere } from '../lib/owed-here'
import type { PersonsQueue } from '../lib/persons-queue'
import type { AttentionRequest } from '../lib/attention'
import type { PersonsQueueRow } from '../lib/persons-queue'
import type { WaitingLine } from '../lib/waiting-lines'
import { parseLinkTarget } from '../../../shared/link-resolution'
import type { AskedOfWindow, AsksWindow, WindowDid } from '../../../shared/asked-of-window'
import type { LinkResolution } from '../../../shared/runtime-ipc'
import type { TranscriptTarget } from '../../../shared/transcript-target'
import { isWindowPlace, WINDOW_PLACES, type PlaceWord } from '../../../shared/window-places'

type Asked<Kind extends AskedOfWindow['kind']> = Extract<AskedOfWindow, { kind: Kind }>
type ToOpen = Exclude<AskedOfWindow, Asked<'answer' | 'to-do' | 'waiting'>>

/** Stands under what the assistant passes on, for the person and for the agent who asked. */
const VIA_ASSISTANT = 'via assistant'

const did = (says: string): WindowDid => ({ done: true, says })
const not = (says: string): WindowDid => ({ done: false, says })
const NEEDS_A_PRESS = not('Only the person can settle that, with a press on its card.')

/** The one part of a question that words can answer; null where it takes a press on its card. */
function takesWords(row: PersonsQueueRow | undefined) {
  const asks = row?.question?.words
  const [part] = asks?.parts ?? []
  if (row?.kind !== 'a-question' || !asks || !part) return null
  return asks.move || part.providerPart || asks.parts.length > 1 ? null : part
}

/**
 * Does what the assistant asks, each by the way a person's own press takes, and says how it ended.
 * The keyboard stays where it was, as nobody pressed anything here.
 */
export function useAskedOfWindow({
  persons,
  live,
  waiting,
  readWhole,
  goToCard,
  goToTheWork,
  onScreenNow,
  resolveLink,
  pressLink,
  goToPage,
}: {
  persons: PersonsQueue
  /** The cards of the conversations this window holds. */
  live: Readonly<Ref<readonly AttentionRequest[]>>
  /** What Waiting on you lists, one line each. */
  waiting: Readonly<Ref<readonly WaitingLine[]>>
  /** Whether everything that waits for the person has been read. */
  readWhole: () => boolean
  goToCard: (sessionId: string, target: TranscriptTarget) => Promise<boolean>
  goToTheWork: (sessionId: string) => Promise<void>
  onScreenNow: Readonly<Ref<string | null>>
  resolveLink: ResolveMessageLink
  pressLink: () => (answer: LinkResolution) => Promise<boolean>
  goToPage: (page: PlaceWord) => void
}): AsksWindow {
  const cardOf = (id: string): { readonly sessionId: string } | undefined =>
    live.value.find((one) => one.requestId === id && !one.sent) ?? questionOf(id)
  const questionOf = (id: string): PersonsQueueRow | undefined =>
    persons.view.value?.rows.find((one) => one.requestId === id && !answeredHere(one))
  const todoOf = (id: string) => persons.todoCards.value.find(({ row }) => row.key === id)
  const notWaiting = (): WindowDid =>
    not(
      readWhole()
        ? 'That is not waiting for the person.'
        : 'Not everything that waits could be read yet. Try again in a moment.',
    )

  function whatWaits(): WindowDid {
    const lines = waiting.value.flatMap(({ key, name, rest, opens }, at) => {
      const id = 'requestId' in opens && opens.requestId ? opens.requestId : key
      const where = 'sessionId' in opens ? `, conversation ${opens.sessionId}` : ''
      const part = takesWords(questionOf(id))
      const words = questionOf(id)?.question?.words
      return [
        `${String(at + 1)}. ${name}${rest} (id ${id}${where})`,
        ...(words ? [`   In full: ${words.prompt}`] : []),
        ...(part?.options.length
          ? [`   Choices: ${part.options.map(({ label }) => label).join(', ')}`]
          : []),
        part || todoOf(id) ? '   You can pass on their answer.' : '   It takes the person’s press.',
      ]
    })
    if (readWhole())
      return did(lines.length === 0 ? 'Nothing waits for the person.' : lines.join('\n'))
    const short = 'Not everything that waits could be read. Ask again in a moment.'
    return lines.length === 0 ? not(short) : did([...lines, short].join('\n'))
  }

  /** The way there, or why there is none. */
  async function theWayTo({
    kind,
    target,
  }: ToOpen): Promise<WindowDid | (() => Promise<WindowDid>)> {
    if (kind === 'page') {
      const word = target.toLowerCase()
      const page = Object.keys(WINDOW_PLACES)
        .filter(isWindowPlace)
        .find((one) => one === word || WINDOW_PLACES[one].name.toLowerCase() === word)
      if (page === undefined) return not(`There is no page called ${target}.`)
      return async () => {
        goToPage(page)
        return did(`${WINDOW_PLACES[page].name} is open.`)
      }
    }
    if (kind === 'question') {
      const card = cardOf(target)
      const sessionId = card?.sessionId ?? todoOf(target)?.row.sessionId
      if (sessionId === undefined) return notWaiting()
      return async () => {
        if (card) {
          if (await goToCard(sessionId, { kind: 'question', requestId: target }))
            return did('The question is open.')
        } else {
          await goToTheWork(sessionId)
          if (onScreenNow.value === sessionId)
            return did('The conversation that asks for it is open.')
        }
        return not('The window could not get to that question.')
      }
    }
    const link =
      parseLinkTarget(target) === null
        ? `brocrew://conversation/${encodeURIComponent(target)}`
        : target
    const answer = await resolveLink(link)
    if (answer.state === 'none') return not(`Nothing is called ${target}.`)
    if (answer.opens === null) return not(linkFailureReason(answer))
    return async () =>
      (await pressLink()(answer))
        ? did(`${answer.title ?? target} is open.`)
        : not('The window could not open that conversation.')
  }

  async function open(asked: ToOpen): Promise<WindowDid> {
    const way = await theWayTo(asked)
    if (typeof way !== 'function') return way
    const keyboard = document.activeElement
    if (!(await leaveEverySheet()))
      return not('Something the person has written in is open in front, so nothing was opened.')
    const said = await way()
    await nextTick()
    const now = document.activeElement
    if (
      keyboard instanceof HTMLElement &&
      now !== keyboard &&
      !now?.matches('input, textarea') &&
      keyboard.matches('input, textarea') &&
      keyboard.checkVisibility()
    )
      keyboard.focus({ preventScroll: true })
    return said
  }

  async function answer({ target, words }: Asked<'answer'>): Promise<WindowDid> {
    const row = questionOf(target)
    const part = takesWords(row)
    if (!row || !part) return cardOf(target) || todoOf(target) ? NEEDS_A_PRESS : notWaiting()
    if (persons.presses.get(row.key)?.is === 'sending')
      return not('An answer to that is already on its way.')
    if ([...persons.typedAnswers(target).values()].flat().join('').trim() !== '')
      return not('The person has begun to answer that on its card, so nothing was sent.')
    const choice = part.options.find(({ label }) => label.toLowerCase() === words.toLowerCase())
    if (choice === undefined && !part.typed)
      return not(`It takes one of: ${part.options.map(({ label }) => label).join(', ')}.`)
    await persons.answer(row, {
      kind: 'answer',
      answers: {
        [part.id]:
          choice === undefined ? [`${words}\n\n${VIA_ASSISTANT}`] : [choice.label, VIA_ASSISTANT],
      },
    })
    const press = persons.presses.get(row.key)
    if (press?.is === 'refused') return not(press.said)
    return did(`Sent as the person’s answer: ${choice?.label ?? words}`)
  }

  async function settle({ target, done, words }: Asked<'to-do'>): Promise<WindowDid> {
    const card = todoOf(target)
    if (!card?.listed || card.pending || card.taken)
      return cardOf(target) ? NEEDS_A_PRESS : notWaiting()
    if ((persons.todoNotes.get(target) ?? '').trim() !== '')
      return not('The person has begun a note on that to-do, so nothing was sent.')
    await persons.answerTodo(
      card.row,
      done,
      words === '' ? VIA_ASSISTANT : `${words}\n\n${VIA_ASSISTANT}`,
    )
    const after = todoOf(target)
    if (after?.taken) return did(`Marked as ${done ? 'Done' : 'Can’t do it'}.`)
    return not(after?.said ?? 'That to-do is not waiting for the person any more.')
  }

  return async (asked) => {
    if (asked.kind === 'waiting') return whatWaits()
    const target = asked.target.trim()
    if (asked.kind === 'answer') return answer({ ...asked, target })
    if (asked.kind === 'to-do') return settle({ ...asked, target })
    return open({ ...asked, target })
  }
}
