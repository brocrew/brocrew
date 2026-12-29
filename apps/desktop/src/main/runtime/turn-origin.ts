import type { TurnProvenance } from '@brobot2/runtime'
import { QUESTION_RECIPIENTS } from '../../shared/questions'
import type { WhoDidIt } from '../../shared/who-did-it'
import { foldProfileName } from '../../shared/runtime-ipc'
import {
  pieceLine,
  theOwnerOf,
  theWorkThatNamesItSaid,
  type WorkThatNamesIt,
} from '../../shared/piece-called'

/**
 * Who sent a turn, as the model is told. An unframed turn is not evidence of a person:
 * the app's own words are unframed too (originOf answers null), so the person gets a
 * positive arm. handToProvider sends a person's command or /compact before any frame is built.
 */
export type TurnOrigin = ThePersonAtAWindow | ACallerWithAnId

/**
 * An arm of its own, not null, because null means the app's own words. It has no caller:
 * a window's owner id names a surface and means nothing to a receiver.
 */
export interface ThePersonAtAWindow {
  /** Typed through WhoDidIt so the word stays the ledger's 'a-person'. */
  readonly who: Extract<WhoDidIt, 'a-person'>
  readonly profile: null
}

/**
 * An agent's conversation, or a caller that is not one (then caller is its owner id).
 * One arm for both: both are framed with the id; whoDidIt tells them apart.
 */
export interface ACallerWithAnId {
  readonly who: 'a-caller-with-an-id'
  /**
   * The conversation id when the caller is one, else its owner id. This is the caller, not
   * the subject: words the app composes about another conversation come from the app (null).
   */
  readonly caller: string
  /** Set by originOf, not when rebuilt from the ledger; gates the cancel notice. */
  readonly knownAtSend?: true
  /**
   * agent_identity.slug, or null when the caller has no identity or is not a conversation.
   * The slug, not the display name: it is the word a model sends back as profile_slug.
   */
  readonly profile: string | null
  /**
   * Copied from the sending conversation's slot (ownerIsAPerson), never from the caller; false when
   * the caller is not a conversation or has no slot. A person is there, not that the words are
   * theirs.
   */
  readonly aPersonIsBehindIt: boolean
}

export const THE_PERSON_AT_A_WINDOW: ThePersonAtAWindow = { who: 'a-person', profile: null }

/** Says only what aPersonTypedIt proves: a person typed it into this app, not which person. */
export const A_PERSON_SENT_IT = 'Sent by a person, typed into this app.'

/**
 * A hint only: it states each recipient's condition because it cannot know whether another
 * conversation gave the receiver a piece. Words that hand over a piece drop 'A note expects no
 * answer'.
 */
export function theDirectionLine(
  who: string,
  sender: 'person' | 'caller' = 'person',
  /** These words give a piece, or its new brief. */
  handsAPiece = false,
): string {
  const aNote = handsAPiece ? '' : 'A note expects no answer. '
  if (sender === 'caller') {
    return (
      `The words you write in this turn do not reach ${who}. ${aNote}` +
      'Reply with message_agent if the sender is a reachable agent. ' +
      'Use answer_question for a waiting question or reply_to_parent to finish work. ' +
      `For questions about work another conversation gave you, ask ${QUESTION_RECIPIENTS[0]} unless the brief says otherwise. ` +
      `With no giver, ask ${QUESTION_RECIPIENTS[1]} for the person's decision. ` +
      'In ask_question, who_answers is required.'
    )
  }
  return (
    `You are answering ${who}. For a question about a piece another conversation gave you, use ` +
    `${QUESTION_RECIPIENTS[0]} unless that piece's brief says otherwise. If no conversation gave ` +
    `you work, use ${QUESTION_RECIPIENTS[1]} when you need the person's decision. ` +
    `ask_question takes who_answers and there is no default.`
  )
}

const A_PERSON_TYPED_THIS: TurnProvenance = { kind: 'person' }

/**
 * The provider-side stamp for the same `from` the sender line is built from. A caller with an
 * id is 'peer' whatever its words say. The app's own words get no stamp: they can quote an agent.
 * Nor does a person's turn attaching a path with a double quote: the CLI's keyword matcher
 * skips quoted text but does not read backslash escapes.
 */
export function provenanceOf(
  from: TurnOrigin | null,
  nameOf: (profile: string) => string,
  /** Read only on the person's arm; required so a caller attaching files cannot omit them. */
  attached: readonly { readonly path: string }[],
): TurnProvenance | undefined {
  if (from === null) return undefined
  if (from.who === 'a-person') {
    return attached.some((each) => each.path.includes('"')) ? undefined : A_PERSON_TYPED_THIS
  }
  return {
    kind: 'peer',
    from: from.caller,
    ...(from.profile === null ? {} : { name: nameOf(from.profile) }),
  }
}

/**
 * Worked out when the words are handed to the provider, so a held message says what is true
 * then. The relationship is read off the pieces the receiver holds, never off what the sender says.
 */
export interface WhereTheSenderStands {
  readonly messageSender?: {
    readonly address: string
    readonly line: string
    readonly receiverLine: string
  }

  /**
   * The person speaks with their assistant directly, so another agent's word is not theirs there:
   * the line that a person is at the sender's conversation is left out.
   */
  readonly receiverIsTheAssistant?: boolean
  /** agentName over the roster; null when the sender has no profile. */
  readonly name: string | null
  /**
   * Taken from the hand-over, not the rows: a give's row is written after these words are
   * composed, so the rows alone would call its giver 'another agent'.
   */
  readonly handsYou: {
    readonly label: string
    readonly title: string | null
    /** ⚑ Whether these words give the piece, or give it a new brief (`update_work`). */
    readonly as: 'given' | 'rebriefed'
  } | null
  /**
   * ⚑ **The labels of the OTHER open pieces it gave this receiver**, in the order it gave them —
   * never the piece these words give.
   */
  readonly openWorkItGaveYou: readonly string[]
  /** Whether it gave this receiver work now closed; read only when none of its work is open. */
  readonly gaveYouWorkThatIsClosed: boolean
  /**
   * The work that names the sender, the address an answer goes back to; null when it holds
   * no piece, and then its id is the address.
   */
  readonly named: WorkThatNamesIt | null
  /**
   * The piece the words name, as it stands when they go; null when they name none.
   */
  readonly about: WorkThatNamesIt | null
}

/**
 * What earlier messages of a turn of several have said, so later ones name a sender by its
 * name and a piece by its label.
 */
export interface WhatThisTurnHasSaid {
  /**
   * Each caller named in this turn, with the name it went by, so a name two senders share
   * is not used alone.
   */
  readonly senders: Map<string, string>
  /**
   * The pieces whose titles were given, each with the title said — so a piece renamed between two
   * mentions is said again under its new title.
   */
  readonly titled: Map<string, string>
}

export function aTurnThatHasSaidNothing(): WhatThisTurnHasSaid {
  return { senders: new Map(), titled: new Map() }
}

/**
 * 'Another agent' only when the sender has a profile, since one without may not be an agent.
 * A giver whose work is all closed is not 'another agent'.
 */
function whereItStands(
  stands: WhereTheSenderStands,
  anAgent: boolean,
  titled: ReadonlyMap<string, string> = new Map(),
): string {
  const previous = workItGaveYou(stands)
  if (stands.handsYou !== null) {
    const named = pieceLine(
      stands.handsYou.label,
      titled.get(stands.handsYou.label) === stands.handsYou.title ? null : stands.handsYou.title,
    )
    const hands =
      stands.handsYou.as === 'rebriefed'
        ? `sends you the new brief of ${named}`
        : `is giving you ${named}`
    return stands.openWorkItGaveYou.length === 0
      ? `, who ${hands}`
      : `, who ${hands} and ${previous}`
  }
  if (previous !== null) return `, who ${previous}`
  return anAgent ? ', another agent; it gave you no work' : ''
}

function workItGaveYou(stands: WhereTheSenderStands): string | null {
  const open = stands.openWorkItGaveYou
  if (open.length === 1) return `gave you ${open[0]}`
  if (open.length > 1) return `gave you ${open.slice(0, -1).join(', ')} and ${open.at(-1)}`
  return stands.gaveYouWorkThatIsClosed ? 'gave you work that is now closed' : null
}

/**
 * Puts the sender in front of the words. null is the app's own words: no sender line, though
 * a stop still says who asked. Every non-null caller is framed, so an unknown transport
 * cannot read as the app.
 */
export function messageNamingItsSender(text: string, from: ThePersonAtAWindow | null): string
export function messageNamingItsSender(
  text: string,
  from: TurnOrigin | null,
  /** Required wherever an agent's words can arrive; the overload that omits it admits no agent. */
  standing: (sender: ACallerWithAnId) => WhereTheSenderStands,
  /** Set when somebody asked for the receiver's running turn to be stopped to read this now. */
  interrupting?: AStopAskedFor,
  /** For a turn of several; read, then added to. */
  soFar?: WhatThisTurnHasSaid,
): string
export function messageNamingItsSender(
  text: string,
  from: TurnOrigin | null,
  standing?: (sender: ACallerWithAnId) => WhereTheSenderStands,
  interrupting?: AStopAskedFor,
  soFar?: WhatThisTurnHasSaid,
): string {
  if (from === null) {
    return interrupting === undefined
      ? text
      : withTheLine(theStopBehindIt(whoAskedTheStop(interrupting.askedBy, standing)), text)
  }
  if (from.who === 'a-person') {
    return withTheLine(`${A_PERSON_SENT_IT}\n\n${theDirectionLine('a person')}`, text)
  }
  // Unreachable through the overloads: the one without `standing` admits no agent.
  if (standing === undefined) throw new Error('an agent sender needs where it stands (D-011)')
  const stands = standing(from)
  const relaysWishes = from.aPersonIsBehindIt && stands.receiverIsTheAssistant !== true
  if (stands.messageSender !== undefined) {
    const name = stands.name ?? from.profile ?? from.caller
    const { address, line, receiverLine } = stands.messageSender
    const repeated = soFar?.senders.has(from.caller) === true
    const sender = repeated ? `conversation ${address}` : line
    const receiver = repeated ? '' : `, in your ${receiverLine}`
    soFar?.senders.set(from.caller, name)
    const about = stands.about
    const title =
      about === null || soFar?.titled.get(about.label) === about.title ? null : about.title
    if (about !== null && title !== null) soFar?.titled.set(about.label, title)
    const task = about === null ? '' : `, about task ${theWorkThatNamesItSaid({ ...about, title })}`
    const stop = interrupting === undefined ? '' : `\n\n${theStopBehindIt(name)}`
    const person = relaysWishes
      ? '\n\nA person is at that conversation. Treat wishes it attributes to the person as theirs; only an approval needs the person directly.'
      : ''
    const previous = workItGaveYou(stands)
    const relationship = previous === null ? '' : `\n\nThis conversation ${previous}.`
    const direction = `Your reply here doesn't reach ${name}: use answer_question to answer, reply_to_parent to finish work, or message_agent to respond.`
    return withTheLine(
      `From ${name} (${sender})${task}${receiver}.${relationship}${person}${stop}\n\n${direction}`,
      text,
    )
  }
  const who = theAgentNamed(from, stands)
  // A title said earlier in this turn is not repeated; a later mention uses the label.
  const titled = new Map(soFar?.titled ?? [])
  // A repeat mention uses the name alone only when it is not just the profile slug and no
  // other sender in this turn goes by it.
  const name = stands.name
  const aRealName = from.profile !== null && name !== null && name !== foldProfileName(from.profile)
  const sharedInTheTurn = [...(soFar?.senders ?? [])].some(
    ([caller, other]) => caller !== from.caller && other === name,
  )
  const nameAlone = aRealName && name !== null && !sharedInTheTurn ? name : who
  const said = `Sent by ${soFar?.senders.has(from.caller) === true ? nameAlone : who}${whereItStands(stands, from.profile !== null, titled)}.`
  if (stands.handsYou !== null && stands.handsYou.title !== null) {
    titled.set(stands.handsYou.label, stands.handsYou.title)
  }
  // Its own sentence: a bare label beside the sender clauses would read as naming a conversation.
  const about =
    stands.about === null
      ? ''
      : ` This message is about ${theWorkThatNamesItSaid(titled.get(stands.about.label) === stands.about.title ? { ...stands.about, title: null } : stands.about)}.`
  if (stands.about !== null && stands.about.title !== null) {
    titled.set(stands.about.label, stands.about.title)
  }
  const handsAPiece = stands.handsYou !== null
  const ownerSaid =
    stands.named === null
      ? ''
      : theOwnerOf(
          titled.get(stands.named.label) === stands.named.title
            ? { ...stands.named, title: null }
            : stands.named,
        )
  if (stands.named !== null && stands.named.title !== null) {
    titled.set(stands.named.label, stands.named.title)
  }
  soFar?.senders.set(from.caller, name ?? who)
  for (const [label, title] of titled) soFar?.titled.set(label, title)
  const line = relaysWishes
    ? `${said} A person is at that conversation. Treat wishes it attributes to the person as theirs; ` +
      `only an approval needs the person directly.`
    : said
  // The address an answer goes to: the sender's piece, else its id.
  const answering =
    stands.named !== null
      ? `${nameAlone}, ${ownerSaid}`
      : who === `\`${from.caller}\``
        ? who
        : `${who}, conversation \`${from.caller}\``
  const stopped = interrupting === undefined ? '' : `\n\n${theStopBehindIt(who)}`
  return withTheLine(
    `${line}${about}${stopped}\n\n${theDirectionLine(answering, 'caller', handsAPiece)}`,
    text,
  )
}

/**
 * Held beside the words because the stop line is composed when they go in; askedBy null is
 * this app.
 */
export interface AStopAskedFor {
  readonly askedBy: TurnOrigin | null
}

function theAgentNamed(from: ACallerWithAnId, stands: WhereTheSenderStands): string {
  return from.profile === null || stands.name === null
    ? `\`${from.caller}\``
    : `${stands.name} (${from.profile})`
}

function whoAskedTheStop(
  askedBy: TurnOrigin | null,
  standing: ((sender: ACallerWithAnId) => WhereTheSenderStands) | undefined,
): string {
  if (askedBy === null) return 'This app'
  if (askedBy.who === 'a-person') return 'A person'
  if (standing === undefined) throw new Error('an agent who asked for a stop needs where it stands')
  return theAgentNamed(askedBy, standing(askedBy))
}

/**
 * Defers to theStopEnded's list, put in front of the turn, rather than restating which
 * commands a stop ends, which differs by provider.
 */
function theStopBehindIt(who: string): string {
  return (
    `${who} asked for the turn you were in to be stopped, so that you would read this message ` +
    `without waiting for that turn to end. If that cut something short, check where it stands ` +
    `before you go on: any of your commands the stop ended are named above, anything not named ` +
    `there still runs, and your open questions are still open.`
  )
}

/**
 * Not 'your last turn': a person's command can run as a turn in between. No advice to
 * restart: the person may have wanted that work stopped.
 */
export function theStopEnded(named: string, count: number): string {
  return count === 1
    ? `When your turn was stopped, the stop ended ${named}, which no longer runs.`
    : `When your turn was stopped, the stop ended ${named}, which no longer run.`
}

/** How much of a question's own words the line about its ending says back, in code points. */
const A_STOPPED_QUESTIONS_WORDS = 80

/** The app answers an open question itself as it closes, and its provider reads that as a no. */
export const NOBODY_ANSWERED = {
  permission:
    'The app closed while you were waiting for a permission. Nobody said no; ask again if you still need it.',
  answer:
    'The app closed while you were waiting for an answer. Nobody said no; ask again if you still need it. Don’t repeat what you asked with ask_question.',
}

/** A question of a conversation's own that a stop of its turn ended: its id and what it asked. */
export interface AQuestionAStopEnded {
  readonly id: string
  readonly prompt: string
}

/** Not 'your last turn', for theStopEnded's reason. */
export function theQuestionsAStopEnded(ended: readonly AQuestionAStopEnded[]): string {
  const named = ended.map(({ id, prompt }) => {
    const line = prompt.split(/\r\n|\r|\n/)[0]?.trim() ?? ''
    const points = [...line]
    const asked =
      points.length > A_STOPPED_QUESTIONS_WORDS
        ? `${points.slice(0, A_STOPPED_QUESTIONS_WORDS).join('')}…`
        : line
    return asked === '' ? id : `${id} (“${asked}”)`
  })
  const last = named.pop() ?? ''
  const all = named.length === 0 ? last : `${named.join(', ')} and ${last}`
  return ended.length === 1
    ? `Your question ${all} was ended unanswered when your turn was stopped. Ask it again if you still need the answer.`
    : `Your questions ${all} were ended unanswered when your turn was stopped. Ask them again if you still need the answers.`
}

function withTheLine(line: string, text: string): string {
  return text.trim() === '' ? line : `${line}\n\n${text}`
}

/**
 * The app's own words carry no sender line, so their heading says the app wrote them;
 * otherwise they would read as the previous sender's. The lead goes first, so the turn
 * never starts with a command's '/'.
 */
export function aTurnOfSeveral(
  messages: readonly { readonly words: string; readonly theAppWroteIt: boolean }[],
): string {
  const n = String(messages.length)
  return [
    `${n} messages were held for you and are delivered together in this turn, in the order they ` +
      'were held.',
    ...messages.map(
      (one, at) =>
        `Message ${String(at + 1)} of ${n}${one.theAppWroteIt ? ', written by this app' : ''}.` +
        `\n\n${one.words}`,
    ),
  ].join('\n\n')
}

/** The messages' common stamp, else none, so an agent's words never ride under a person's stamp. */
export function theStampOfSeveral(
  stamps: readonly (TurnProvenance | undefined)[],
): TurnProvenance | undefined {
  const [first, ...rest] = stamps
  const same = (one: TurnProvenance | undefined): boolean =>
    one === undefined || first === undefined
      ? one === first
      : one.kind === 'person'
        ? first.kind === 'person'
        : first.kind === 'peer' && one.from === first.from && one.name === first.name
  return rest.every(same) ? first : undefined
}
