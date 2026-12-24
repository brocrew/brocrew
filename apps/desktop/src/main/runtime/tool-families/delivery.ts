import { aSentence } from '../../../shared/a-sentence'
import { type EndedPieceDetail } from '../work-records'
import {
  type NewBriefDelivery,
  type TellDelivery,
  type TheStopAMessageGot,
  type Told,
} from '../message-records'
import { type TakeBackRefused } from '../host-split/host-command-contracts'
import { ASKED_TO_STOP, type WhereAnAskLanded } from '../../../shared/how-work-stopped'
import { AStartThatDidNotHappen, SessionStillStarting, unavailableOn } from '../session-unavailable'
import { type AgentToolAnswer } from '@brobot2/runtime'
import { aServerNotReached, RemoteSessionDisconnected } from '@brobot2/runtime/remote'
import { type Provider, providerDescriptor, visibleProviderDescriptors } from '@brobot2/shared'
import { type ReplyOutcome, theStoppedWork } from '../reply-rails'
import { TOOL_SENTENCES, refuseTool } from './refusals'
import { type ToolName } from './catalog'
import { type WhenItWasAskedToStop } from '../agent-tool-answer-words'
import { aWakeRefused, aWakeThatDidNotHappen } from './launch-failures'
import { refusalAnswer } from './answers'
import { clockTimeFrom } from '../../../shared/clock'
import { didIt } from '../../../shared/who-did-it'
import { conversationLine } from '../../../shared/conversation-address'

export const WHEN_THE_ASK_LANDED: Readonly<
  Record<Exclude<WhereAnAskLanded, 'the-turn-that-ended-last'>, WhenItWasAskedToStop>
> = {
  'no-turn-was-running': 'no-turn-running',
  'a-turn-that-ended-earlier': 'an-earlier-turn',
  'a-turn-that-is-running-now': 'the-turn-running-now',
}

export function anEndedPieceSaid(detail: EndedPieceDetail, readAt: number): string {
  const when = detail.at === undefined ? '' : ` at ${clockTimeFrom(detail.at, readAt)}`
  const actor = detail.nextSteps?.actor
  const nonConversation = actor !== undefined && actor.who !== 'an-agent'
  const called = nonConversation ? didIt(actor) : detail.called
  const by = called === undefined ? '' : ` by ${called}`
  const yours = !nonConversation && detail.endedByYou === true
  const { label } = detail
  let ended: string
  switch (detail.state) {
    case 'answered':
      ended = yours ? `You answered ${label}${when}` : `${label} was answered${by}${when}`
      break
    case 'closed':
      ended = yours ? `You closed ${label}${when}` : `${label} was closed${by}${when}`
      break
    case 'withdrawn':
      ended = yours ? `You took ${label} back${when}` : `${label} was taken back${by}${when}`
      break
    default:
      return TOOL_SENTENCES['that-piece-has-ended']
  }
  if (detail.nextSteps !== undefined) {
    const { title, outcome, address, heldTasks, heldByCaller } = detail.nextSteps
    const stop = heldByCaller ? ' Stop work on it; no further reply is owed.' : ''
    const retitle = detail.yoursToRetitle ? ' Only its title can still change.' : ''
    const note =
      heldTasks.length === 0
        ? ''
        : ` To note something, set the status of a task you hold: ${heldTasks.join(', ')}.`
    const ending = when === '' && by === '' && !yours ? '' : ` ${ended}.`
    const continuation =
      actor?.who === 'a-person'
        ? ' Leave it to the person, or ask them before continuing.'
        : address === null
          ? ''
          : ` To have more done, give_work with to: ${address}.`
    return `Not changed: task ${detail.label} · ${title} has ended (${outcome ?? detail.state}) and keeps that outcome.${ending}${stop}${retitle}${note}${continuation}`
  }
  const act = !detail.yoursToRetitle
    ? 'stop work on that piece; no further reply is owed.'
    : detail.state === 'answered' && !yours
      ? `read its answer with list_tasks, naming ${label}; only its title may still be changed.`
      : 'only its title may still be changed.'
  return `${act} ${ended}, so nothing was changed.`
}

export function aTaskChoiceSaid(names: readonly string[], count: number): string {
  if (names.length === 0) return 'Name the task in piece. Nothing was changed.'
  const remaining = count - names.length
  const more = remaining === 0 ? '' : ` and ${String(remaining)} more (list_tasks)`
  return `Name the task in piece. You hold ${String(count)}: ${names.join(', ')}${more}. Nothing was changed.`
}

/** Keys with no value are left out, not null. */
export function takeBackDetail(
  piece: string,
  refused: TakeBackRefused,
): Readonly<Record<string, unknown>> {
  switch (refused.rail) {
    case 'no-piece-by-that-name':
      return { piece }
    case 'that-piece-was-already-answered':
      return {
        ...refused.ended,
        piece,
        ...(refused.outcome === null ? {} : { answered: refused.outcome }),
        ...(refused.resources.length === 0 ? {} : { resources: refused.resources }),
      }
    case 'that-piece-was-already-taken-back':
    case 'that-piece-was-already-closed':
      return { ...refused.ended, piece }
    case 'that-is-your-own-work':
    case 'that-work-is-being-sent':
    case 'that-conversation-has-not-started':
      return { piece, label: refused.label }
    default: {
      const exhaustive: never = refused
      void exhaustive
      return { piece }
    }
  }
}

export function theQuestionsItEnded(endedQuestions: number): string {
  return endedQuestions === 0
    ? ''
    : `. ${String(endedQuestions)} question${
        endedQuestions === 1
          ? ' it had asked about that work has'
          : 's it had asked about that work have'
      } ended with it, so answering ${endedQuestions === 1 ? 'it' : 'them'} now is refused`
}

/** A person's command goes alone (RuntimeHost.theTurnItTakes), so say "until it is free". */
const WITH_WHATEVER_ELSE_IS_HELD =
  'with whatever else is held for it, oldest first (a person\u2019s command goes on its own)'

export function whatReachedItsHolder(
  owner: string,
  label: string,
  told: Told<NewBriefDelivery>,
  what: 'a-stop' | 'a-stop-asked' | 'a-new-brief' | 'its-inputs',
  /**
   * Why what is held waits for more than the holder's turn, when it does — said IN PLACE of
   * *until it is free*.
   */
  waits: string | null,
): string {
  const untilItIsFree = waits === null ? ` until ${owner} is free` : ''
  const withTheRest = `then goes out ${WITH_WHATEVER_ELSE_IS_HELD}`
  switch (told.delivery) {
    case 'sent':
      return `${owner} has been told.`
    case 'held':
      if (what === 'a-stop' || what === 'a-stop-asked') {
        return `${owner} will be told with its next input.`
      }
      if (what === 'a-new-brief') return `${owner} will get the new brief with its next input.`
      if (waits !== null) return `${owner} is not told yet: it is held. ${waits}`
      return `${owner} is not told yet: it is held${untilItIsFree}, ${withTheRest}.`
    case 'with-its-give':
      return `${owner} is not told yet: the give of ${label} is still held${untilItIsFree}, and the new brief goes out with it, in place of the first.${
        waits === null ? '' : ` ${waits}`
      }`
    case 'after-it-ended':
      return `${label} had ended before its new brief reached ${owner}, so the new brief was not sent: any answer to it is to the brief before.`
    case 'not-delivered':
      return `${owner} could not be told. ${told.whyNotTold}`
  }
}

/** Names the receipt's recipient when there is one. A not-delivered answer says where it stays. */
export function whereTheReplyWent(
  replied: Extract<ReplyOutcome, { readonly giver: string }>,
): string {
  const { label } = replied
  const recipient = replied.receipt?.recipient
  const giver =
    recipient === undefined ? replied.giver : conversationLine(recipient.address, recipient.title)
  const inItsPlace = replied.tookItsPlace
    ? ` The conversation that gave ${label} could never be reopened, so your answer went to the conversation that took its place.`
    : ''
  switch (replied.delivered) {
    case 'sent':
      return `it went to ${giver} straight away.${inItsPlace}`
    case 'held':
      return replied.why === undefined
        ? `it is held until ${giver} is free, then goes out ${WITH_WHATEVER_ELSE_IS_HELD}.${inItsPlace}`
        : `it is held for ${giver}. ${aSentence(replied.why)}${inItsPlace}`
    case 'kept':
      return `kept on ${label}; ${giver} gets it when it next starts, or later if its provider’s usage limit holds then.${inItsPlace}`
    case 'not-delivered':
      return `${giver} could not be told: ${aSentence(replied.why)} Your answer stays on ${label}, where ${giver} can read it with list_tasks, but nothing will tell it to look: tell the person here.`
  }
}

export const AS_A_DELIVERY: Readonly<Record<NewBriefDelivery, TellDelivery>> = {
  sent: 'sent',
  held: 'held',
  'not-delivered': 'not-delivered',
  'with-its-give': 'held',
  'after-it-ended': 'not-delivered',
}

/** Said as a rule, for when what the stop ended is not known. */
export function theRuleOfAStopForWords(provider: Provider | undefined, called: string): string {
  if (provider === undefined) {
    return (
      visibleProviderDescriptors(false)
        .map(
          (descriptor, index) =>
            `${index === 0 ? 'On' : 'on'} ${descriptor.displayName}, ${descriptor.words.interruptSummary}`,
        )
        .join('; ') + '.'
    )
  }
  const words = providerDescriptor(provider).words.stopForWords
  return `${words.beforeName}${called}${words.afterName}`
}

export function whatBecameOfTheStop(
  now: {
    readonly stop: TheStopAMessageGot
    readonly askedOf: string | null
    readonly ended?: readonly string[]
    readonly stillRunning?: readonly string[]
    readonly provider?: Provider
  },
  /** Its name alone: the receipt's first sentence already named it in full. */
  called: string,
  /** Omit the effect on the words when their delivery is unknown. */
  what: 'this message' | 'your answer' | 'your reason' | null,
  yours: (conversation: string) => boolean,
  nameOf: (conversation: string) => string,
  /** Set when the receipt already says what the held words wait for. */
  itsWaitIsSaid = false,
): { readonly structured: Readonly<Record<string, unknown>>; readonly said: string } {
  const notStopped = { asked_to_stop: false, not_stopped_because: now.stop }
  const waits = what === null ? '' : `; ${what} waits for that turn to end`
  switch (now.stop) {
    case 'asked': {
      const runs = now.stillRunning ?? []
      const left =
        now.ended === undefined
          ? theRuleOfAStopForWords(now.provider, called)
          : `${
              now.ended.length === 0
                ? 'The stop ended none of its commands'
                : `The stop ended ${theStoppedWork(now.ended)}`
            }${runs.length === 0 ? '' : `; ${called} still has ${theStoppedWork(runs)} running in the background`}.`
      return {
        structured: {
          asked_to_stop: true,
          ...(now.ended === undefined ? {} : { ended: now.ended }),
          ...(runs.length === 0 ? {} : { still_running: runs }),
        },
        said: `The turn ${called} was running was ${ASKED_TO_STOP}${what === null ? '' : `, so that ${what} need not wait for that work to finish`}, and ${called} is told you asked for the stop. ${left}`,
      }
    }
    case 'not-needed':
      return {
        structured: notStopped,
        said: 'No running turn needed stopping.',
      }
    case 'not-below-you':
      return {
        structured: notStopped,
        said: `${called} is no longer working on the sender's piece, so its turn was not stopped${waits}.`,
      }
    case 'a-person-is-replacing-its-turn':
      return {
        structured: notStopped,
        said: `A person is already stopping the turn ${called} was running to give it their own words, so it was not interrupted again${what === null ? '' : `; ${what} goes with or after theirs`}.`,
      }
    case 'a-person-is-being-asked':
      return {
        structured: notStopped,
        said:
          itsWaitIsSaid || what === null
            ? `The turn ${called} is running was not interrupted: stopping it would answer for the person it waits on.`
            : `The turn ${called} is running waits for a person's answer, and stopping it would answer for them, so it was not interrupted${waits}.`,
      }
    case 'it-is-waiting-on-an-answer': {
      const owedBy = now.askedOf
      if (owedBy !== null && yours(owedBy)) {
        return {
          structured: { ...notStopped, asked_of: owedBy },
          said: `The turn ${called} is running waits for your answer to its question, and stopping it would throw that question away, so it was not interrupted. Answer it with answer_question${waits}.`,
        }
      }
      return {
        structured: { ...notStopped, ...(owedBy === null ? {} : { asked_of: owedBy }) },
        said: `The turn ${called} is running waits for an answer from ${owedBy === null ? 'another conversation' : nameOf(owedBy)}, and stopping it would throw that question away, so it was not interrupted${waits}.`,
      }
    }
    case 'could-not-be-asked':
      return {
        structured: notStopped,
        said: `The turn ${called} was running could not be asked to stop${what === null ? '' : `, so ${what} waits for that turn to end`}. interrupt_agent can ask again.`,
      }
    case 'a-person-started-its-turn':
      return {
        structured: notStopped,
        said: `A person's own words started the turn ${called} is running, so it was not interrupted${waits}.`,
      }
    case 'already-asked':
      return {
        structured: notStopped,
        said: `The turn ${called} was running had already been ${ASKED_TO_STOP}, so it was not asked again${what === null ? '' : `; ${what} goes in as that turn ends`}.`,
      }
  }
}

/** One classification for message_agent and give_work, so both say a failure the same way. */
export function whatADeliveryMet(
  error: unknown,
  agent: string,
  tool: Extract<ToolName, 'message_agent' | 'give_work'>,
): AgentToolAnswer {
  // Only this type gets the wake's words.
  if (error instanceof AStartThatDidNotHappen) {
    // not-recorded: the launch it waited on failed before the conversation was recorded.
    const { cause } = error
    const unavailable = unavailableOn(cause)
    if (unavailable === 'not-recorded') {
      // A retried message_agent meets no-such-agent; a retried give starts a new conversation.
      return refusalAnswer(
        tool === 'give_work'
          ? refuseTool('the-start-it-waited-on-did-not-happen', { agent })
          : refuseTool('no-such-agent', { agent }),
      )
    }
    const unwoken = aWakeThatDidNotHappen(error.cause)
    if (unwoken === null) throw error.cause
    console.warn(
      `${tool}: the start did not happen (${unwoken.because}): ${
        error.cause instanceof Error ? error.cause.message : String(error.cause)
      }`,
    )
    return refusalAnswer(aWakeRefused(unwoken, agent))
  }
  if (error instanceof RemoteSessionDisconnected && error.sent !== undefined)
    return refusalAnswer(refuseTool('that-server-may-have-it', { agent }))
  const unreached = aServerNotReached(error)
  if (unreached !== null) {
    return refusalAnswer(
      refuseTool('that-server-cannot-be-reached', {
        agent,
        ...(unreached.said === null ? {} : { linkSaid: unreached.said }),
      }),
    )
  }
  const said = error instanceof Error ? error.message : String(error)
  // A reservation still starting clears with nobody acting; one being closed never starts.
  if (error instanceof SessionStillStarting && !error.closing) {
    return refusalAnswer(refuseTool('that-conversation-has-not-started', { agent, said }))
  }
  return refusalAnswer(refuseTool('agent-cannot-take-a-message', { agent, said }))
}
