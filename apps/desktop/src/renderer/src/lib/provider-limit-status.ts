import type { AgentState } from '../../../shared/agent-state-contracts'
import type {
  ConversationProviderBlock,
  LastKnownProviderBlock,
  QueuedMessageDisclosure,
  SignInWait,
} from '../../../shared/runtime-ipc'

import { waitingForAPick } from '../../../shared/agent-state'
import { fullTime } from './clock'
import { resetWords, usageProviderName, type UsageProviderNames } from './usage-limit'
import { limitsDisplayWords } from './limits-display'

export interface ProviderBlockFacts {
  readonly providerBlock?: ConversationProviderBlock | null
  readonly providerBlockStatus?: 'current' | 'unavailable'
  readonly providerBlockLastKnown?: LastKnownProviderBlock | null
}

export interface ProviderLimitDisplay {
  readonly word: string
  readonly short: string
  readonly detail: string
  readonly history?: string
}

/** Omission is no update; an unavailable reading is never renewed by a retained value. */
export function mergeProviderBlock(
  before: ProviderBlockFacts | null | undefined,
  update: ProviderBlockFacts | null | undefined,
): ProviderBlockFacts {
  const status =
    update?.providerBlockStatus === 'current' && update.providerBlock === undefined
      ? before?.providerBlockStatus
      : (update?.providerBlockStatus ?? before?.providerBlockStatus)
  return {
    ...(before?.providerBlock !== undefined ? { providerBlock: before.providerBlock } : {}),

    ...(update?.providerBlock !== undefined ? { providerBlock: update.providerBlock } : {}),
    ...(status !== undefined ? { providerBlockStatus: status } : {}),
    ...(before?.providerBlockLastKnown !== undefined
      ? { providerBlockLastKnown: before.providerBlockLastKnown }
      : {}),
    ...(update?.providerBlockLastKnown !== undefined
      ? { providerBlockLastKnown: update.providerBlockLastKnown }
      : {}),
  }
}

function historicalStop(
  facts: ProviderBlockFacts,
  now: number,
  names?: UsageProviderNames,
): string | null {
  const block = facts.providerBlockLastKnown
  if (block == null || now < block.asOf || now >= block.displayUntil) return null
  return limitsDisplayWords.lastKnown(block, names)
}

function resetDetail(block: ConversationProviderBlock, now: number): string | null {
  if (block.resetsAt === null) return null
  const at = fullTime(block.resetsAt)
  if (!at) return null
  return block.resetsAt > now ? `Reported reset: ${at}` : `Reported reset: ${at} (passed)`
}

/** A reset passing is not a host clear. Only future resets add a countdown. */
function countdown(block: ConversationProviderBlock, now: number): string | null {
  return block.resetsAt !== null && block.resetsAt > now ? resetWords(block.resetsAt, now) : null
}

export function providerLimitDisplay(
  facts: ProviderBlockFacts | null | undefined,
  state: AgentState | undefined,
  now: number,
  names?: UsageProviderNames,
): ProviderLimitDisplay | null {
  if (state === undefined || (state.is !== 'idle' && state.is !== 'scheduled')) return null
  if (facts?.providerBlockStatus === 'unavailable') {
    const history = historicalStop(facts, now, names)
    return {
      word: 'Current limit status unavailable',
      short: 'Limit unavailable',
      detail: ['The current limit status could not be read.', history].filter(Boolean).join(' · '),
      ...(history === null ? {} : { history }),
    }
  }
  const block = facts?.providerBlock
  if (facts?.providerBlockStatus !== 'current' || block == null) return null
  const stopped = `Stopped: ${usageProviderName(block.provider, names, 'the provider')}’s limit`
  const reset = countdown(block, now)
  return {
    word: reset === null ? stopped : `${stopped} · ${reset}`,
    short: `${usageProviderName(block.provider, names, 'Provider')} limit`,
    detail: [stopped, resetDetail(block, now)].filter(Boolean).join(' · '),
  }
}

export interface MessageLimitDisplay extends ProviderLimitDisplay {
  readonly heldWord: string
  readonly heldShort: string
}

/** The full snapshot owns membership; omitted hold fields retain facts only for that same ID. */
export function mergeHeldMessages(
  before: readonly QueuedMessageDisclosure[] | null | undefined,
  incoming: readonly QueuedMessageDisclosure[],
): readonly QueuedMessageDisclosure[]
export function mergeHeldMessages(
  before: readonly QueuedMessageDisclosure[] | null | undefined,
  incoming: null,
): null
export function mergeHeldMessages(
  before: readonly QueuedMessageDisclosure[] | null | undefined,
  incoming: readonly QueuedMessageDisclosure[] | null,
): readonly QueuedMessageDisclosure[] | null
export function mergeHeldMessages(
  before: readonly QueuedMessageDisclosure[] | null | undefined,
  incoming: readonly QueuedMessageDisclosure[] | null,
): readonly QueuedMessageDisclosure[] | null {
  if (incoming === null) return null
  const retained = new Map(before?.map((one) => [one.id, one]))
  return incoming.map((one) => {
    const old = retained.get(one.id)
    const status =
      one.holdReasonStatus === 'current' && one.holdReason === undefined
        ? old?.holdReasonStatus
        : (one.holdReasonStatus ?? old?.holdReasonStatus)
    const reason = one.holdReason !== undefined ? one.holdReason : old?.holdReason
    return {
      ...one,
      holdReason: reason,
      holdReasonStatus: status,
    }
  })
}

/** What a message held for a changed sign-in waits for. A running turn's end is said as ever. */
const SIGN_IN_WAIT_WORD: Readonly<Record<Exclude<SignInWait, 'its-turn'>, string>> = {
  'a-person': 'waiting for your answer',
  'its-background-work': 'waiting for background work',
  'its-planning': 'waiting for planning',
  nothing: 'reopening',
  'a-person-to-reopen-it': 'waiting for you to reopen it',
}

const heldFor = (
  heldShort: string,
  detail?: string,
  heldWord = heldShort,
): MessageLimitDisplay => ({
  word: `not sent · ${heldWord}`,
  short: `not sent · ${heldShort}`,
  heldWord,
  heldShort,
  detail: detail ?? `not sent · ${heldWord}`,
})

/**
 * Reasons belong to live message IDs, never to every message in a stopped conversation. A limit
 * that could not be read holds nothing, so it is no reason.
 */
export function messageLimitDisplay(
  disclosure: QueuedMessageDisclosure | null | undefined,
  now: number,
  pausedInItsRecord = false,
): MessageLimitDisplay | null {
  const held = whatElseHolds(disclosure, now)
  if (!disclosure?.paused && !pausedInItsRecord) return held
  const paused = heldFor('paused', 'Everyone is paused.')
  // A record says neither what else holds the message nor whether it goes by itself.
  if (held !== null || pausedInItsRecord) return paused
  return {
    ...paused,
    heldWord: 'until Resume',
    heldShort: 'until Resume',
    detail: `${paused.detail} This goes after Resume.`,
  }
}

/** What would hold a message with no pause on, or null where only the running turn does. */
function whatElseHolds(
  disclosure: QueuedMessageDisclosure | null | undefined,
  now: number,
): MessageLimitDisplay | null {
  if (disclosure?.waitsForAPick !== undefined)
    return heldFor(waitingForAPick(disclosure.waitsForAPick))
  const signIn = disclosure?.waitsForItsSignIn
  if (signIn === 'its-turn') return null
  if (signIn !== undefined)
    return heldFor(
      SIGN_IN_WAIT_WORD[signIn],
      'The sign-in changed. This goes in once the conversation is reopened on the current one.',
    )
  const reason = disclosure?.holdReason
  if (disclosure?.holdReasonStatus !== 'current' || reason == null) return null
  const wait = 'waiting for the limit to reset'
  const reset = countdown(reason, now)
  return heldFor(
    wait,
    [`not sent · ${wait}`, resetDetail(reason, now)].filter(Boolean).join(' · '),
    reset === null ? wait : `${wait} · ${reset}`,
  )
}
