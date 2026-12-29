import type { Ref } from 'vue'
import { leaveEverySheet } from '../components/OverlayHost.vue'
import type { DrawerTab } from '../lib/drawer'
import { linkFailureReason, type ResolveMessageLink } from '../lib/message-links'
import { answeredHere } from '../lib/owed-here'
import type { PersonsQueue } from '../lib/persons-queue'
import type { PersonsQueueRow } from '../lib/persons-queue'
import type { WaitingLine } from '../lib/waiting-lines'
import type { PersonDocument } from '../../../shared/person-documents'
import { parseLinkTarget } from '../../../shared/link-resolution'
import type {
  AskedOfWindow,
  AsksWindow,
  SIDE_PANELS,
  WindowDid,
} from '../../../shared/asked-of-window'
import { agentName, type AgentIdentityName, type LinkResolution } from '../../../shared/runtime-ipc'
import type { QueueOutcome, SendInput } from '../../../shared/runtime-ipc-parts/sessions'
import { LOOKS_LIKE_A_COMMAND, theCommandItNames } from '../../../shared/slash-command'
import { readableError } from '../lib/session-record'
import { did, keepingTheKeyboard, not } from '../lib/window-did'
import type { StartEnded } from './useRuntimeConversations'
import { isAPress, usePressesForPerson } from './usePressesForPerson'
import { MOVE_IT } from '../../../shared/move-request'
import { isWindowPlace, WINDOW_PLACES, type PlaceWord } from '../../../shared/window-places'

type Asked<Kind extends AskedOfWindow['kind']> = Extract<AskedOfWindow, { kind: Kind }>
type ToOpen = Asked<'conversation' | 'question' | 'page' | 'agent' | 'file'>
type WayThere = WindowDid | (() => Promise<WindowDid>)
type ToWrite = Asked<'write' | 'start'>

/** Stands under what the assistant passes on, for the person and for the agent who asked. */
const VIA_ASSISTANT = 'via assistant'

const AN_AGENT =
  'That is an agent, not a conversation. Find their conversations with list_agents and write to the one the person means. Start a new one only if there is none, or if they want one.'
const NOT_YET = 'This can’t be passed on yet. Open it for the person.'

const PANEL_TABS: Readonly<Record<(typeof SIDE_PANELS)[number], DrawerTab>> = {
  agent: 'open',
  work: 'work',
  files: 'changes',
  info: 'info',
}

/** What a line's request goes by: the id each of the assistant's tools takes. */
const idOf = ({ key, opens }: WaitingLine): string =>
  ('requestId' in opens ? opens.requestId : undefined) ?? key

/** The agents that go by this slug, or else by this name. */
function agentsCalled(called: string, known: readonly AgentIdentityName[]) {
  const name = called.toLowerCase()
  const bySlug = known.filter(({ slug }) => slug.toLowerCase() === name)
  if (bySlug.length) return bySlug
  return known.filter(({ slug }) => agentName(slug, known).toLowerCase() === name)
}

/** The one part of a question that words can answer; null where it takes a press on its card. */
function takesWords(row: PersonsQueueRow | undefined) {
  const asks = row?.question?.words
  const [part] = asks?.parts ?? []
  if (row?.kind !== 'a-question' || !asks || !part) return null
  const takesMore = asks.parts.length > 1 || (part.multiSelect && part.options.length > 0)
  return part.providerPart || takesMore ? null : part
}

/**
 * Does what the assistant asks, each by the way a person's own press takes, and says how it ended.
 * The keyboard stays where it was, as nobody pressed anything here.
 */
export function useAskedOfWindow({
  persons,
  waiting,
  readWhole,
  openWaiting,
  resolveLink,
  pressLink,
  goToPage,
  showPanel,
  files,
  agents,
  queueMessage,
  startAs,
}: {
  persons: PersonsQueue
  /** What Waiting on you lists, one line each. */
  waiting: Readonly<Ref<readonly WaitingLine[]>>
  /** Whether everything that waits for the person has been read. */
  readWhole: () => boolean
  /** Opens what a line leads to; false where it didn't open. */
  openWaiting: (line: WaitingLine) => Promise<boolean>
  resolveLink: ResolveMessageLink
  pressLink: () => (answer: LinkResolution) => Promise<boolean>
  goToPage: (page: PlaceWord) => void
  /** Shows this part of the side panel; false where what is on screen has none. */
  showPanel: (tab: DrawerTab) => boolean
  files: {
    /** What Files lists now; null where it could not be read. */
    listed: () => Promise<readonly PersonDocument[] | null>
    /** Goes to Files and opens one; answers why it did not open. */
    openListed: (file: PersonDocument) => Promise<string | null>
    /** The name of a file kept with a piece of work, by its id; null where none can be read. */
    keptName: (id: string) => Promise<string | null>
    /** Opens one; false where it is not on the screen then. */
    openKept: (id: string) => Promise<boolean>
  }
  agents: () => readonly AgentIdentityName[] | null
  /** The person's words to a conversation: now where it is free, else as its next. */
  queueMessage: (input: SendInput) => Promise<QueueOutcome>
  /** A new conversation with this agent, as its own form starts it. */
  startAs: (profileId: string, words: string) => Promise<StartEnded>
}): AsksWindow {
  const press = usePressesForPerson()
  const lineOf = (id: string): WaitingLine | undefined =>
    waiting.value.find((line) => idOf(line) === id)
  const questionOf = (id: string): PersonsQueueRow | undefined =>
    persons.view.value?.rows.find((one) => one.requestId === id && !answeredHere(one))
  const todoOf = (id: string) => persons.todoCards.value.find(({ row }) => row.key === id)
  const notWaiting = (): WindowDid =>
    not(
      readWhole()
        ? 'That is not waiting for the person.'
        : 'Not everything that waits could be read yet. Try again in a moment.',
    )

  /** Why the assistant can't settle what goes by this id. */
  function cannotSettle(id: string): WindowDid {
    const line = lineOf(id)
    if (line === undefined) return notWaiting()
    return not(
      line.question ? NOT_YET : 'Only the person can settle that, with a press on its card.',
    )
  }

  function whatWaits(): WindowDid {
    const lines = waiting.value.flatMap((line, at) => {
      const { name, rest, opens, question } = line
      const id = idOf(line)
      const where = 'sessionId' in opens ? `, conversation ${opens.sessionId}` : ''
      const part = takesWords(questionOf(id))
      const words = questionOf(id)?.question?.words
      return [
        `${String(at + 1)}. ${name}${rest} (id ${id}${where})`,
        ...(words ? [`   In full: ${words.prompt}`] : []),
        ...(words?.move ? [`   Moves to: ${words.move.destinationName}`] : []),
        ...(part?.options.length
          ? [`   Choices: ${part.options.map(({ label }) => label).join(', ')}`]
          : []),
        part || todoOf(id)
          ? '   You can pass on their answer.'
          : `   ${question ? NOT_YET : 'It takes the person’s press.'}`,
      ]
    })
    if (readWhole())
      return did(lines.length === 0 ? 'Nothing waits for the person.' : lines.join('\n'))
    const short = 'Not everything that waits could be read. Ask again in a moment.'
    return lines.length === 0 ? not(short) : did([...lines, short].join('\n'))
  }

  /** What this address, id or link leads to, or why nowhere. */
  async function conversationCalled(target: string) {
    const link =
      parseLinkTarget(target) === null
        ? `brocrew://conversation/${encodeURIComponent(target)}`
        : target
    const answer = await resolveLink(link)
    if (answer.state === 'none') return not(`Nothing is called ${target}.`)
    if (answer.opens === null) return not(linkFailureReason(answer))
    return { ...answer, opens: answer.opens }
  }

  function toPage(target: string): WayThere {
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

  function toQuestion(target: string): WayThere {
    const line = lineOf(target)
    if (line === undefined) return notWaiting()
    return async () => {
      if (!(await openWaiting(line))) return not('The window could not get to that.')
      if ('settingsOf' in line.opens) return did(`${line.name}’s settings are open.`)
      return did(
        line.opens.requestId ? 'The question is open.' : 'The conversation it waits in is open.',
      )
    }
  }

  function toAgent(called: string): WayThere {
    const agent = agentCalled(called)
    if ('done' in agent) return agent
    const opens = { identityId: agent.id }
    return async () =>
      (await pressLink()({
        state: 'available',
        kind: 'agent',
        title: agent.name,
        status: null,
        opens,
      }))
        ? did(`${agent.name}’s page is open.`)
        : not('The window could not open that agent’s page.')
  }

  async function toFile(target: string): Promise<WayThere> {
    const listed = await files.listed()
    const itsPlace = ({ server, path }: PersonDocument) =>
      server === null ? path : `${server}: ${path}`
    // A folder's path ends with a separator, which an agent may leave out.
    const bare = (path: string) => path.replace(/(?<=.)[\\/]$/, '')
    const found =
      listed?.filter((file) =>
        [file.path, itsPlace(file)].some((path) => bare(path) === bare(target)),
      ) ?? []
    const [file] = found
    if (found.length > 1)
      return not(`Several files have that path: ${found.map(itsPlace).join(', ')}.`)
    if (file?.opens === 'nowhere')
      return not(`That is on ${file.server ?? 'another computer'}, and can’t be opened from here.`)
    if (file !== undefined)
      return async () => {
        const why = await files.openListed(file)
        return why === null ? did(`${file.title} is open.`) : not(why)
      }
    const name = await files.keptName(target)
    if (name !== null)
      return async () =>
        (await files.openKept(target))
          ? did(`${name} is open.`)
          : not('The window could not open that file.')
    return not(
      listed === null
        ? 'The person’s files could not be read. Try again in a moment.'
        : `There is no file ${target} under Files or kept with a task.`,
    )
  }

  async function toConversation({ target, panel }: Asked<'conversation'>): Promise<WayThere> {
    const answer = await conversationCalled(target)
    if ('done' in answer) return answer
    const name = answer.title ?? target
    return async () => {
      if (!(await pressLink()(answer))) return not('The window could not open that conversation.')
      if (panel === undefined || showPanel(PANEL_TABS[panel])) return did(`${name} is open.`)
      return not(`${name} is open, but without a side panel: it is only shown to read.`)
    }
  }

  /** The way there, or why there is none. */
  function theWayTo(asked: ToOpen): WayThere | Promise<WayThere> {
    if (asked.kind === 'conversation') return toConversation(asked)
    if (asked.kind === 'page') return toPage(asked.target)
    if (asked.kind === 'agent') return toAgent(asked.target)
    if (asked.kind === 'file') return toFile(asked.target)
    return toQuestion(asked.target)
  }

  async function open(asked: ToOpen): Promise<WindowDid> {
    const way = await theWayTo(asked)
    if (typeof way !== 'function') return way
    return keepingTheKeyboard(async () =>
      (await leaveEverySheet())
        ? way()
        : not('Something the person has written in is open in front, so nothing was opened.'),
    )
  }

  async function answer({ target, words }: Asked<'answer'>): Promise<WindowDid> {
    const row = questionOf(target)
    const part = takesWords(row)
    if (todoOf(target)?.listed) return not('That is a to-do: say whether it is done.')
    if (!row || !part) return cannotSettle(target)
    if (persons.presses.get(row.key)?.is === 'sending')
      return not('An answer to that is already on its way.')
    const choice = part.options.find(({ label }) => label.toLowerCase() === words.toLowerCase())
    if (choice === undefined && !part.typed)
      return not(`It takes one of: ${part.options.map(({ label }) => label).join(', ')}.`)
    const { move } = row.question?.words ?? {}
    if (move && choice) {
      const moves = choice.label === MOVE_IT
      await keepingTheKeyboard(() => persons.move(row, moves ? 'move' : 'here'))
      const press = persons.presses.get(row.key)
      if (press?.is === 'refused') return not(press.said)
      return did(moves ? `Moved to ${move.destinationName}.` : 'The request stays where it is.')
    }
    const said =
      choice === undefined ? [`${words}\n\n${VIA_ASSISTANT}`] : [choice.label, VIA_ASSISTANT]
    let taken = false
    await persons.answer(row, { kind: 'answer', answers: { [part.id]: said } }, () => {
      taken = true
    })
    if (taken) return did(`Sent as the person’s answer: ${choice?.label ?? words}`)
    const press = persons.presses.get(row.key)
    return not(press?.is === 'refused' ? press.said : 'It had just ended, so nothing was sent.')
  }

  async function settle({ target, done, words }: Asked<'to-do'>): Promise<WindowDid> {
    const card = todoOf(target)
    if (takesWords(questionOf(target)))
      return not('That is a question, not a to-do: give the person’s answer in words.')
    if (!card?.listed || card.pending || card.taken)
      return card ? notWaiting() : cannotSettle(target)
    await persons.answerTodo(
      card.row,
      done,
      words === '' ? VIA_ASSISTANT : `${words}\n\n${VIA_ASSISTANT}`,
    )
    const after = todoOf(target)
    if (after?.taken) return did(`Marked as ${done ? 'Done' : 'Can’t do it'}.`)
    return not(after?.said ?? 'That to-do is not waiting for the person any more.')
  }

  async function write({ kind, target, words }: ToWrite): Promise<WindowDid> {
    // Anything after a command's name is an argument to it.
    const named = theCommandItNames(words)
    const isCommand = named !== null && LOOKS_LIKE_A_COMMAND.test(named.base)
    const said = isCommand ? words : `${words}\n\n${VIA_ASSISTANT}`
    return kind === 'write' ? writeInto(target, said) : startWith(target, said)
  }

  async function writeInto(target: string, text: string): Promise<WindowDid> {
    const found = await conversationCalled(target)
    if ('done' in found) return agentsCalled(target, agents() ?? []).length ? not(AN_AGENT) : found
    if (!('sessionId' in found.opens)) return not(AN_AGENT)
    const { sessionId } = found.opens
    const name = found.title ?? target
    try {
      const { outcome } = await queueMessage({ sessionId, text, viaAssistant: true })
      if (outcome === 'sent') return did(`Sent to ${name}.`)
    } catch (cause) {
      return not(readableError(cause))
    }
    const approval = waiting.value.some(
      ({ opens, question }) =>
        !question && 'requestId' in opens && opens.requestId && opens.sessionId === sessionId,
    )
    return did(
      `It waits in line in ${name}.${
        approval ? ' An approval is open there, and stays for the person.' : ''
      }`,
    )
  }

  /** The one agent called this, by its own name or the one it is shown with, or why there is none. */
  function agentCalled(called: string): WindowDid | { id: string; slug: string; name: string } {
    const known = agents()
    if (known === null) return not('The agents could not be read yet. Try again in a moment.')
    const found = agentsCalled(called, known)
    const [agent] = found
    if (agent === undefined) return not(`There is no agent called ${called}.`)
    if (found.length > 1)
      return not(
        `Several agents are called ${called}: ${found.map(({ slug }) => slug).join(', ')}.`,
      )
    return { id: agent.id, slug: agent.slug, name: agentName(agent.slug, known) }
  }

  async function startWith(called: string, text: string): Promise<WindowDid> {
    const agent = agentCalled(called)
    if ('done' in agent) return agent
    await leaveEverySheet()
    const ended = await keepingTheKeyboard(() => startAs(agent.slug, text))
    const why = 'why' in ended && ended.why !== null ? ` ${ended.why}` : ''
    if (ended.is === 'sent')
      return did(`A new conversation with ${agent.name} is open, and it is sent.`)
    if (ended.is === 'not-started') return not(`The conversation did not start.${why}`)
    return not(
      `The conversation is open, but the message was not sent.${
        ended.inItsBox ? ' It stands in its message box.' : ''
      }${why}`,
    )
  }

  return async (asked) => {
    if (asked.kind === 'waiting') return whatWaits()
    const target = asked.target.trim()
    if (asked.kind === 'answer') return answer({ ...asked, target })
    if (asked.kind === 'to-do') return settle({ ...asked, target })
    if (asked.kind === 'write' || asked.kind === 'start') return write({ ...asked, target })
    if (isAPress(asked)) return press({ ...asked, target })
    return open({ ...asked, target })
  }
}
