import type { AgentIdentities } from '../../../shared/runtime-ipc'
import type { AttentionRequest } from './attention'
import { aProviderNotChosenSays } from './front-door-words'
import { plainChatPreview } from './markdown'
import { waitingCards, type WaitingCardEntry } from './owed-here'
import { THE_AGENT } from './permission-offer'
import { whatTheAgentWants } from './permission-words'
import type { PersonsQueue } from './persons-queue'
import { isAnApproval, type PersonsQueueRow } from './persons-queue-rows'

/** Said wherever everything that waits is listed and a list couldn't be read. */
export const COULD_NOT_READ_ALL = "Couldn't read everything waiting. Trying again…"

/** What a line leads to: a card in a conversation, a conversation, or an agent's settings. */
type WaitingLineOpens =
  { readonly sessionId: string; readonly requestId?: string } | { readonly settingsOf: string }

/** One thing that waits for the person, in one sentence that starts with a name to press. */
export interface WaitingLine {
  readonly key: string
  readonly name: string
  /** The rest of the sentence, with what joins it to the name. */
  readonly rest: string
  readonly opens: WaitingLineOpens
  /** It asks for an answer, not for an approval or a decision. */
  readonly question?: true
}

const says = (words: string): string => `: ${plainChatPreview(words)}`

function wants(card: AttentionRequest['card'], name: string): string {
  const said = card?.kind === 'permission' ? whatTheAgentWants(card.request, name) : null
  return said === null ? ' needs an approval' : said.slice(name.length)
}

function askedOf(row: PersonsQueueRow): string {
  const prompt =
    row.question?.words?.prompt ??
    row.words?.prompt ??
    (row.liveCard?.kind === 'userInput' ? row.liveCard.request.questions[0]?.prompt : undefined)
  return prompt ? says(prompt) : ' has a question'
}

/** A provider's card with no questions on it asks to approve something, such as a plan. */
const questionOn = (card: AttentionRequest['card']): { readonly question?: true } =>
  card?.kind === 'userInput' && card.request.questions.length > 0 ? { question: true } : {}

/** A sentence about a piece of work starts with the piece: "W3.1 with Ada stopped." */
function ofWork(sentence: string): Pick<WaitingLine, 'name' | 'rest'> {
  const end = sentence.indexOf(' ')
  return { name: sentence.slice(0, end), rest: sentence.slice(end) }
}

function lineOf(
  card: WaitingCardEntry,
  nameOf: (slug: string) => string,
): Omit<WaitingLine, 'key'> {
  if (card.from === 'not-chosen') {
    const { slug } = card.agent
    const name = nameOf(slug)
    return {
      name,
      rest: aProviderNotChosenSays(name).slice(name.length),
      opens: { settingsOf: slug },
    }
  }
  if (card.from === 'live') {
    const { who, kind, card: drawn, asked, sessionId, requestId } = card.request
    const name = who ?? THE_AGENT
    return {
      name,
      rest: kind === 'permission' ? wants(drawn, name) : says(asked),
      opens: { sessionId, requestId },
      ...questionOn(drawn),
    }
  }
  const opens = { sessionId: card.row.sessionId }
  switch (card.from) {
    case 'persons': {
      const { row } = card
      const name = row.chain[0]?.name ?? THE_AGENT
      return {
        name,
        rest: isAnApproval(row) ? wants(row.liveCard, name) : askedOf(row),
        opens: { ...opens, requestId: row.requestId },
        ...(row.question?.words ? { question: true as const } : questionOn(row.liveCard)),
      }
    }
    case 'todo':
      return { name: card.row.askedByName, rest: says(card.row.text), opens }
    case 'ask': {
      const { askedBy, about } = card.row
      return { name: askedBy, rest: ` asked to set the rules ${about} follows`, opens }
    }
    case 'server':
      return { name: card.row.askedBy, rest: ' asks you to add an MCP server', opens }
    case 'stopped':
      return { ...ofWork(`${card.row.who} ${card.row.says}`), opens }
    case 'incidents':
    case 'recoveries':
    case 'stalled':
      return { ...ofWork(card.row.says), opens }
  }
}

/** Every card of Waiting on you that still waits, one line each, the longest waiting first. */
export function waitingLines(
  persons: PersonsQueue,
  identities: AgentIdentities | null,
  live: readonly AttentionRequest[],
  nameOf: (slug: string) => string,
): readonly WaitingLine[] {
  return Object.values(waitingCards(persons, identities, live))
    .flat()
    .filter(({ waits }) => waits)
    .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity) || 0)
    .map((card) => ({ key: card.key, ...lineOf(card, nameOf) }))
}
