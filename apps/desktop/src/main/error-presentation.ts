import {
  KEY_OVER_ITS_SPENDING_LIMIT,
  KEY_REJECTED,
  KEY_WITHOUT_CREDIT,
} from '../shared/api-key-error'
import { errorPresentationSchema, whatItPrinted, type ErrorPresentation } from '@brobot2/runtime'
import { SUPPORTED_PROVIDERS, providerDescriptor, type Provider } from '@brobot2/shared'
import type { TranscriptEvent } from '../shared/conversation-events'
import type { ErrorFacts } from '../shared/error-facts'
import { errorFactsForEvent } from '../shared/error-diagnostic'
import { nextStepAfter } from '../shared/refusal-next-step'
import { providerDefinitions } from './providers'
import { couldNotStart, stoppedUnexpectedly } from './runtime/session-unavailable'

type ErrorEvent = Extract<TranscriptEvent, { type: 'error' }>
type Unanswered = NonNullable<ErrorEvent['unanswered']>
type Display = Required<Omit<ErrorPresentation, 'providersWords' | 'whileOpen' | 'details'>> &
  Pick<ErrorPresentation, 'providersWords' | 'details'>

/** When this app was opened: a line written before then may promise only what outlives a restart. */
const OPENED_AT = Date.now()

const AUTH_ERROR_NOTICE =
  'This profile’s sign-in was rejected, so this conversation cannot continue. Start a new conversation to sign in again — the launcher will offer it.'
const GENERIC_STALE_NOTICE =
  'The sign-in this conversation was launched with is no longer valid. Its transcript is kept. ' +
  'Check the provider’s sign-in in Providers before continuing.'

export function billingNotice(name: string | undefined, onAServer = false): string {
  if (name === undefined) {
    return (
      'The provider would not run this turn on the account this conversation runs on, because of ' +
      'that account’s billing. Add credit to it, then send this conversation a message to carry on.'
    )
  }
  return (
    `This turn was refused on the account this conversation’s ${name} login belongs to, ` +
    'because of that account’s billing. Check its plan and billing, then send this ' +
    'conversation a message to carry on.' +
    (onAServer
      ? ''
      : ` Or save an API key under “API key” on the ${name} card in Providers; conversations ` +
        'started after that run on it.')
  )
}

/** The first sentence is the one its row in Settings and the box in the conversation say. */
const REFUSED_ON_A_SERVER =
  'The sign-in on this server was refused. Settings → Providers shows how to sign in again.'

export function replacedSignInNotice(name: string): string {
  return (
    `${name} refused this agent’s sign-in, so this turn stopped. This app replaces it by itself ` +
    'when a newer sign-in to the same account is on this computer, and reopens this conversation. ' +
    `Signing in to ${name} again on the ${name} card in Providers gives it one.`
  )
}

function unansweredNotice(provider: string, unanswered: Unanswered): string {
  const { attempt, of, overloaded, failed, gaveUp, anotherModelHelps, from } = unanswered
  const name = from ?? provider
  const count =
    attempt === undefined ? '' : of === undefined ? ` (${attempt})` : ` (${attempt} of ${of})`
  const why = overloaded
    ? `${name} is overloaded.`
    : failed
      ? `${name} has a problem on its side.`
      : `No answer from ${name}${gaveUp ? '' : ' yet'}.`
  if (!gaveUp) return `${why} Trying again${count}.`
  return `${why} Try again in a few minutes${anotherModelHelps ? ', or choose another model' : ''}.`
}

function signInWords(event: ErrorEvent, name: string | undefined): ErrorEvent {
  if (event.presentation?.providersWords === true) return event
  if (event.onAKey === true || event.signIn?.message !== undefined) return event
  const state = event.signIn?.state ?? (event.cause === 'auth_stale' ? 'stale' : undefined)
  const provider = name ?? 'The provider'
  const message =
    event.signIn?.message ??
    (state === 'stale'
      ? GENERIC_STALE_NOTICE
      : state === 'refused'
        ? `${provider} rejected this sign-in. Check its sign-in in Providers before continuing.`
        : state === 'retrying'
          ? `${provider} is retrying sign-in.`
          : undefined)
  if (state === undefined || message === undefined) return event
  const captions =
    event.signIn?.captions ??
    (state === 'retrying'
      ? {
          stopped: `${provider} sign-in retry stopped.`,
          ended: `${provider} sign-in retry ended.`,
          recovered: `${provider} sign-in recovered.`,
        }
      : undefined)
  if (event.signIn?.message === message && event.signIn?.captions === captions) return event
  return {
    ...event,
    signIn: { ...event.signIn, state, message, ...(captions === undefined ? {} : { captions }) },
  }
}

function presented(event: ErrorEvent, presentation: Display): ErrorEvent {
  return { ...event, presentation }
}

const withDetails = (details: string | undefined): Pick<Display, 'details'> =>
  details === undefined ? {} : { details }

/** Said where a turn ended and nothing goes on by itself. */
export const SEND_A_MESSAGE_TO_CARRY_ON = 'Send a message to carry on.'

/** Said where the app does not go on by itself with a turn it cut off several times in a row. */
export const CUT_OFF_IN_A_ROW = 'Cut off several times in a row. Send a message to go on.'

/** Said where BroCrew closed over a question to the person, and the agent doesn't ask it again. */
export const CLOSED_BEFORE_YOU_ANSWERED =
  'BroCrew was closed before you answered. Send a message to go on.'

/** Resolve display outcomes only; diagnostics, session status and provider lifecycle stay intact. */
export function errorForDisplay(event: TranscriptEvent, name?: string): TranscriptEvent {
  if (event.type !== 'error') return event
  // A server's own: nothing about this computer's sign-in is said of it.
  if (
    event.onAServer === true &&
    event.onAKey !== true &&
    event.presentation === undefined &&
    (event.cause === 'auth' || event.cause === 'auth_stale')
  )
    return presented(event, {
      message: REFUSED_ON_A_SERVER,
      level: 'error',
      terminal: event.fatal,
      repeat: 'same-message-once',
    })
  const observed = signInWords(event, name)
  // The sign-in row owns its existing grouping and ending behavior before ordinary notices.
  if (
    observed.onAKey !== true &&
    (observed.cause === 'auth_stale' || observed.signIn !== undefined)
  )
    return observed
  if (
    observed.onAKey === true &&
    (observed.cause === 'auth' ||
      observed.cause === 'auth_stale' ||
      observed.billingRefused === true)
  )
    return presented(observed, {
      message:
        observed.billingRefused !== true
          ? KEY_REJECTED
          : observed.overSpendingLimit === true
            ? KEY_OVER_ITS_SPENDING_LIMIT
            : KEY_WITHOUT_CREDIT,
      level: 'error',
      terminal: observed.billingRefused === true ? false : observed.fatal,
      repeat: 'same-message-once',
    })
  if (observed.didNotStart !== undefined)
    return presented(observed, {
      message: couldNotStart(name),
      ...withDetails(observed.didNotStart.printed),
      level: 'error',
      terminal: true,
      repeat: 'each',
    })
  if (observed.programStopped !== undefined)
    return presented(observed, {
      message: observed.programStopped.lostThere
        ? 'Some steps may be missing here, and the work may already be done. Ask the agent what it did.'
        : `${stoppedUnexpectedly(name)} ${
            observed.programStopped.startsAgain
              ? 'It carries on by itself.'
              : SEND_A_MESSAGE_TO_CARRY_ON
          }`,
      ...withDetails(whatItPrinted(observed.message)),
      level: 'error',
      terminal: true,
      repeat: 'each',
    })
  if (observed.unanswered !== undefined)
    return presented(observed, {
      message: unansweredNotice(name ?? 'the provider', observed.unanswered),
      ...withDetails(observed.unanswered.gaveUp ? observed.message : undefined),
      level: 'warn',
      terminal: false,
      repeat: 'in-place',
    })
  const supplied = errorPresentationSchema.safeParse(observed.presentation)
  if (supplied.success && supplied.data.message.trim() !== '') {
    return presented(observed, {
      message: supplied.data.message,
      ...(supplied.data.providersWords ? { providersWords: true } : {}),
      ...withDetails(supplied.data.details),
      level: supplied.data.level ?? (observed.fatal ? 'error' : 'warn'),
      terminal: supplied.data.terminal ?? observed.fatal,
      repeat: supplied.data.repeat ?? 'each',
    })
  }
  if (observed.billingRefused === true)
    return presented(observed, {
      message: billingNotice(name, observed.onAServer === true),
      level: 'error',
      terminal: false,
      repeat: 'same-message-once',
    })
  if (observed.cause === 'auth' || observed.cause === 'auth_stale') {
    const message =
      observed.replacesRefusedSignIn === true && name !== undefined
        ? replacedSignInNotice(name)
        : AUTH_ERROR_NOTICE
    return presented(observed, {
      message,
      level: 'error',
      terminal: observed.fatal,
      repeat: 'each',
    })
  }
  if (observed.cause !== undefined)
    return presented(observed, {
      message: `this conversation reported a problem this version does not recognize (${String(observed.cause)})`,
      level: 'error',
      terminal: observed.fatal,
      repeat: 'each',
    })
  return observed
}

/** The same projection is used for live delivery and replay, including rows with no known owner. */
export function transcriptEventForDisplay(
  event: TranscriptEvent,
  owner?: Provider,
): TranscriptEvent {
  const nextStep = event.type === 'turn' ? nextStepAfter(event) : undefined
  if (event.type === 'turn' && nextStep !== undefined) return { ...event, nextStep }
  const provider =
    event.type === 'unknown' ? SUPPORTED_PROVIDERS.find((one) => one === event.provider) : owner
  const projected =
    provider === undefined
      ? event
      : (providerDefinitions[provider].transcripts.eventForDisplay?.(event) ?? event)
  return errorForDisplay(
    projected,
    provider === undefined ? undefined : providerDescriptor(provider).displayName,
  )
}

function whileThisAppIsOpen(event: TranscriptEvent, at: number, openedAt: number): TranscriptEvent {
  // An earlier start's reopening, or its turn kept for Resume, ended with that start.
  if (event.type === 'work_recovery' && at < openedAt) {
    const { type, turn, pieces, since, phase } = event
    return { type, turn, pieces, since, phase: phase === 'pending' ? 'declined' : phase }
  }
  const promise = event.type === 'error' && at >= openedAt && event.presentation?.whileOpen
  return typeof promise === 'string' && event.type === 'error'
    ? { ...event, presentation: { ...event.presentation, message: promise } }
    : event
}

/** Project live and historical wrappers without writing display facts into their saved events. */
export function transcriptMessageForDisplay<T extends { event: TranscriptEvent; at?: number }>(
  message: T,
  owner?: Provider,
  openedAt = OPENED_AT,
): T & { errorFacts?: ErrorFacts } {
  const event = transcriptEventForDisplay(
    whileThisAppIsOpen(message.event, message.at ?? 0, openedAt),
    owner,
  )
  if (event.type !== 'error') return event === message.event ? message : { ...message, event }
  return { ...message, event, errorFacts: errorFactsForEvent(event) }
}
