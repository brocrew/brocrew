import type { AgentIdentities } from '../../../shared/runtime-ipc'
import { providersNotChosenIn } from './agent-store'
import type { AttentionRequest } from './attention'
import { aProviderNotChosenSays } from './front-door-words'
import { plainChatPreview } from './markdown'
import { answeredHere } from './owed-here'
import { THE_AGENT } from './permission-offer'
import { whatTheAgentWants } from './permission-words'
import type { PersonsQueue } from './persons-queue'
import { stopKey } from './persons-queue-beside'
import { isAnApproval, type PersonsQueueRow } from './persons-queue-rows'

/** Said wherever everything that waits is listed and a list couldn't be read. */
export const COULD_NOT_READ_ALL = "Couldn't read everything waiting. Trying again…"
/** Before the first look has answered, and while a count is ahead of its lists. */
export const STILL_READING = 'Still reading what waits. Ask again in a moment.'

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

interface TimedLine extends WaitingLine {
  /** Since when it waits, epoch ms; `null` sorts last. */
  readonly at: number | null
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

/**
 * Everything Waiting on you counts, one line each, the longest waiting first. What the person has
 * answered in this window is left out, also while the list still holds it.
 */
export function waitingLines(
  persons: PersonsQueue,
  identities: AgentIdentities | null,
  live: readonly AttentionRequest[],
  nameOf: (slug: string) => string,
): readonly WaitingLine[] {
  const open = (card: { readonly listed: boolean; readonly pending: boolean }): boolean =>
    card.listed && !card.pending
  const lines: TimedLine[] = [
    ...live
      .filter((one) => !one.sent)
      .map((one) => {
        const name = one.who ?? THE_AGENT
        return {
          key: one.key,
          name,
          rest: one.kind === 'permission' ? wants(one.card, name) : says(one.asked),
          opens: { sessionId: one.sessionId, requestId: one.requestId },
          ...questionOn(one.card),
          at: one.at,
        }
      }),
    ...(persons.view.value?.rows ?? [])
      .filter((row) => !answeredHere(row))
      .map((row) => {
        const name = row.chain[0]?.name ?? THE_AGENT
        return {
          key: row.key,
          name,
          rest: isAnApproval(row) ? wants(row.liveCard, name) : askedOf(row),
          opens: { sessionId: row.sessionId, requestId: row.requestId },
          ...(row.question?.words && !row.question.words.move
            ? { question: true as const }
            : questionOn(row.liveCard)),
          at: row.blockedSince,
        }
      }),
    ...persons.todoCards.value
      .filter((card) => open(card) && !card.taken)
      .map(({ row }) => ({
        key: row.key,
        name: row.askedByName,
        rest: says(row.text),
        opens: { sessionId: row.sessionId },
        at: row.at,
      })),
    ...(persons.asks.value?.rows ?? []).map((one) => ({
      key: one.askId,
      name: one.askedBy,
      rest: ` asked to set the rules ${one.about} follows`,
      opens: { sessionId: one.sessionId },
      at: one.at,
    })),
    ...(persons.serverRequests.value?.rows ?? []).map((one) => ({
      key: one.requestId,
      name: one.askedBy,
      rest: ' asks you to add an MCP server',
      opens: { sessionId: one.sessionId },
      at: one.at,
    })),
    ...[...persons.workCards.value.incidents, ...persons.workCards.value.recoveries]
      .filter(open)
      .map(({ entry }) => ({
        key: entry.key,
        ...ofWork(entry.says),
        opens: { sessionId: entry.sessionId },
        at: entry.at,
      })),
    ...(persons.stalled.value?.rows ?? []).map((row) => ({
      key: row.key,
      ...ofWork(row.says),
      opens: { sessionId: row.sessionId },
      at: row.at,
    })),
    ...persons.stoppedCards.value.filter(open).map(({ row }) => ({
      key: stopKey(row),
      ...ofWork(`${row.who} ${row.says}`),
      opens: { sessionId: row.sessionId },
      at: row.at,
    })),
    ...providersNotChosenIn(identities).map(({ slug }) => {
      const name = nameOf(slug)
      return {
        key: slug,
        name,
        rest: aProviderNotChosenSays(name).slice(name.length),
        opens: { settingsOf: slug },
        at: null,
      }
    }),
  ]
  return lines.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity) || 0)
}
