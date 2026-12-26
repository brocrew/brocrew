import type { PickOnItsWay } from '../../shared/agent-state-contracts'
import type { AgentInfo, RuntimeEvent, SessionHandle } from '@brobot2/runtime'
import { providerDescriptor, type Provider } from '@brobot2/shared'
import {
  PROVIDER_HAS_NOT_REPORTED,
  PROVIDER_NAME,
  type ApprovalModeDisclosure,
  type PlanGoAheadDisclosure,
  type QueuedMessageDisclosure,
  type ConversationProviderBlock,
  type SessionLiveness,
} from '../../shared/runtime-ipc'
import type { SessionSettingsDisclosure, ReportedModel } from '../../shared/model-choice-contracts'
import type { SessionInstructions } from '../../shared/instruction-contracts'
import type { WorkFolderGrant } from '../../shared/work-folders'
import { goAheadNotSent } from '../../shared/the-go-ahead'
import { clockTimeFrom } from '../../shared/clock'
import { instructionScope } from './instruction-scope'
import { queuedDisclosure, type QueuedMessage } from './queued-message'
import { withTheNextPick } from '../models/model-picks'
import { errorMessage } from '@brobot2/runtime/wire-values'

/** A folder an open piece's give granted; it goes when the piece ends. */
export interface HeldGrant {
  /** The folder, as the give spelled it — what a person and the giver read. */
  readonly folder: string
  /**
   * The folder resolved through links. This is what the provider is handed:
   * Codex's sandbox checks a write at its real path.
   */
  readonly reaches: string
  readonly piece: string
  readonly label: string
  readonly givenBy: string
  /** ⚑ Whether its brief has been handed over: until then the grant waits for the turn carrying it. */
  readonly delivered: boolean
}

export type ProviderLimitDisclosure = Pick<
  SessionLiveness,
  'providerBlock' | 'providerBlockStatus' | 'providerBlockLastKnown'
> & {
  readonly queued: readonly QueuedMessageDisclosure[]
}

export type BackgroundWorkEnded = NonNullable<
  Extract<RuntimeEvent, { type: 'background_work' }>['ended']
>

/** What a turn refused on its login was doing; its reopen tells the conversation. */
export interface WhatAFailedTurnWasFor {
  readonly words: boolean
  readonly finished: readonly BackgroundWorkEnded[]
  readonly stillRunning: readonly string[]
  readonly at: number
}

export function aRefusedLoginStoppedText(
  wasFor: WhatAFailedTurnWasFor,
  now: number,
  provider: Provider,
): string {
  const when = clockTimeFrom(wasFor.at, now)
  const name = PROVIDER_NAME[provider]
  const refused = `${name}’s login had changed, and ${name} refused the one this conversation was started with`
  const stopped =
    wasFor.stillRunning.length === 0
      ? ''
      : ` Still running then, and stopped with it: ${wasFor.stillRunning.join('; ')}.`
  const reopened =
    'This app reopened this conversation on the current login; nothing from that turn was sent again.'
  if (wasFor.finished.length === 0) {
    return (
      `At ${when} a turn of your own — one nothing was sent to you for, such as a scheduled ` +
      `wake-up — could not run: ${refused}.${stopped} ${reopened} Check where your work stands.`
    )
  }
  const what = wasFor.finished
    .map((ended) => {
      const said =
        ended.summary ??
        `the background task with the id ${ended.id} ${ended.outcome === 'unknown' ? 'ended' : ended.outcome}`
      return ended.outputFile === undefined
        ? said
        : `${said} — its output is in ${ended.outputFile}`
    })
    .join('; ')
  return (
    `At ${when} background work of yours finished, and the turn that would have told you could not ` +
    `run: ${refused}. What finished: ${what}.${stopped} ${reopened} Check where your work stands.`
  )
}

/** What an agent reads once its turn was refused on a login renewed since: its words are not sent again. */
export function aTurnARefusedLoginCutText(
  wasFor: WhatAFailedTurnWasFor,
  now: number,
  provider: Provider,
): string {
  const stopped =
    wasFor.stillRunning.length === 0
      ? ''
      : ` Your background work stopped with it: ${wasFor.stillRunning.join('; ')}.`
  return (
    `Your turn was cut off at ${clockTimeFrom(wasFor.at, now)}, when ${PROVIDER_NAME[provider]}’s ` +
    `sign-in changed.${stopped} Check what already happened and whether the last message is ` +
    'answered, then continue.'
  )
}

/** Passed to the single-flight `finalize`: the first ending to arrive wins. */
export type SessionEnding = 'closed' | 'close-timeout' | 'stream-ended' | 'stream-failed'

/**
 * Only `stream-failed` is recorded as an error. A close timeout that reaches the
 * single-flight finalizer first wins, so a stream failing after it records `ended`.
 */
export function terminalFor(ending: SessionEnding): 'ended' | 'errored' {
  return ending === 'stream-failed' ? 'errored' : 'ended'
}

/** The send's refusals often end with no full stop; what became of the start follows. */
export function aSentence(message: string): string {
  const trimmed = message.trimEnd()
  return /[.!?…]$/.test(trimmed) ? trimmed : `${trimmed}.`
}

/** One error for both failures: the send itself, and a hold a rail refused. */
export function theGoAheadWasNotSent(error: unknown): Error {
  return new Error(goAheadNotSent(errorMessage(error)), { cause: error })
}

/**
 * `auto` only while running `auto` with no switch back to `ask` queued. A conversation
 * it starts inherits this mode, so a laxness being given up is not passed on.
 * Unlike `approvalDisclosure`, which reports `effective` alone.
 */
export function effectiveApprovalOf(session: { handle: SessionHandle }): 'ask' | 'auto' {
  const { effective, requested } = session.handle.approval
  return effective === 'auto' && requested === 'auto' ? 'auto' : 'ask'
}

/**
 * A change waits for the next turn: `approvalMode` is running now,
 * `pendingApprovalMode` is the next turn's.
 */
export function approvalDisclosure(session: {
  provider: Provider
  handle: SessionHandle
}): ApprovalModeDisclosure {
  const { effective, requested } = session.handle.approval
  const note = describeApprovalMode(session.provider, effective)
  return {
    approvalMode: effective,
    pendingApprovalMode: requested === effective ? null : requested,
    approvalNote:
      requested === effective
        ? note
        : `${note} · ${requested === 'auto' ? 'Auto' : 'Ask'} from your next message`,
    blanketGrants: [...session.handle.blanketGrants],
  }
}

interface PicksOfASession {
  nextConnectionPick?: () => SessionSettingsDisclosure['nextConnection']
  thePickOnItsWay?: () => PickOnItsWay | null
}

/**
 * The pick that comes before the next turn: a model or effort still being applied, or another
 * connection, which its next start runs on and is a model switch to whoever picked it.
 */
export function thePickThatComesFirst(session: PicksOfASession): PickOnItsWay | null {
  return (
    session.thePickOnItsWay?.() ?? (session.nextConnectionPick?.() === undefined ? null : 'model')
  )
}

/** The pick held words wait for, once no turn they also wait for is running. */
export function whatHeldWordsWaitFor(
  session: PicksOfASession & { handle: Pick<SessionHandle, 'status'> },
): PickOnItsWay | null {
  return session.handle.status() === 'idle' ? thePickThatComesFirst(session) : null
}

/**
 * Read from the handle on every call, never cached; `publishStateIfChanged`
 * dedupes on this object's JSON.
 */
export function sessionDisclosures(session: {
  provider: Provider
  handle: SessionHandle
  mailbox?: readonly QueuedMessage[]
  currentProviderLimits?: () => ProviderLimitDisclosure
  reportedBefore?: ReportedModel | null
  nextConnectionPick?: () => SessionSettingsDisclosure['nextConnection']
  thePickOnItsWay?: () => PickOnItsWay | null
  grants?: readonly HeldGrant[]
  recordedOn?: string
  itsSignInMovedOn?: true
}): {
  connectionId?: string
  agent: { label: string; value: string }[]
  approval: ApprovalModeDisclosure
  plan: PlanGoAheadDisclosure
  settings: SessionSettingsDisclosure
  queued: readonly QueuedMessageDisclosure[]
  providerBlock?: ConversationProviderBlock | null
  providerBlockStatus?: 'current' | 'unavailable'
  providerBlockLastKnown?: SessionLiveness['providerBlockLastKnown']
  signInSuperseded?: boolean
  workFolders?: readonly WorkFolderGrant[]
} {
  const settings = settingsDisclosure(session)
  return {
    ...(session.recordedOn === undefined ? {} : { connectionId: session.recordedOn }),
    agent: describeAgent(session.handle.agentInfo, settings),
    approval: approvalDisclosure(session),
    plan: { planNeedsGoAhead: session.handle.planNeedsGoAhead },
    settings,
    queued: queuedDisclosure(session.mailbox, whatHeldWordsWaitFor(session)),
    ...session.currentProviderLimits?.(),
    // The latched flag: `checkSignIn()` can need a Keychain read, too costly on every publish. Shown
    // once this app has said so: a conversation it reopens by itself, unasked, shows nothing.
    ...(session.handle.signInSuperseded === undefined
      ? {}
      : {
          signInSuperseded: session.handle.signInSuperseded && session.itsSignInMovedOn === true,
        }),
    ...(session.handle.stopBackgroundWork === undefined ? {} : { canStopBackgroundWork: true }),
    // Per session, unlike the per-provider `commandOutput` capability: a recording has no
    // handle, so this stays absent even where the provider's capability is available.
    ...(session.handle.commandOutput === undefined ? {} : { canReadCommandOutput: true }),
    ...(session.handle.toolAnswer === undefined ? {} : { canReadToolAnswer: true }),
    ...grantsDisclosed(session.grants, session.handle.workFolders.effective),
  }
}

function grantsDisclosed(
  grants: readonly HeldGrant[] | undefined,
  effective: readonly string[],
): { workFolders?: readonly WorkFolderGrant[] } {
  if (grants === undefined || grants.length === 0) return {}
  return {
    workFolders: grants.map((grant) => ({
      folder: grant.folder,
      piece: grant.piece,
      label: grant.label,
      givenBy: grant.givenBy,
      state: effective.includes(grant.reaches) ? ('applied' as const) : ('queued' as const),
    })),
  }
}

/**
 * A pending model or effort is `null` when nothing is queued, else `{ value }`,
 * where `value` may be `undefined`.
 */
export function settingsDisclosure(session: {
  handle: SessionHandle
  reportedBefore?: ReportedModel | null
  nextConnectionPick?: () => SessionSettingsDisclosure['nextConnection']
}): SessionSettingsDisclosure {
  const { model, reasoningEffort, planMode } = session.handle.settings
  const info = session.handle.agentInfo
  // Claude reports nothing until a reopened conversation's first turn, so fall back
  // to the report kept on its row.
  const kept = session.reportedBefore ?? null
  const nextConnection = session.nextConnectionPick?.()
  return withTheNextPick({
    ...(nextConnection === undefined ? {} : { nextConnection }),
    model: model.effective ?? null,
    pendingModel: Object.is(model.effective, model.requested) ? null : { value: model.requested },
    reasoningEffort: reasoningEffort.effective ?? null,
    pendingReasoningEffort: Object.is(reasoningEffort.effective, reasoningEffort.requested)
      ? null
      : { value: reasoningEffort.requested },
    planMode: planMode.effective,
    pendingPlanMode: planMode.effective === planMode.requested ? null : planMode.requested,
    ...(info?.model === undefined
      ? kept === null
        ? {}
        : { reported: kept }
      : {
          reported: {
            model: info.model,
            ...(info.reasoningEffortReported === true && info.reasoningEffort !== undefined
              ? { effort: info.reasoningEffort }
              : {}),
          },
        }),
  })
}

/**
 * The injected files were read at launch and kept on the session; the provider's
 * list is read off the handle each time.
 */
export function instructionsFor(session: {
  handle: SessionHandle
  instructions: SessionInstructions
  cwd: string
  providerHome: string
}): SessionInstructions {
  const reported = session.handle.instructionSources
  return reported && reported.length > 0
    ? {
        ...session.instructions,
        // Scoped here, where the home and cwd are known, so the renderer never guesses
        // from paths; the provider's order is kept.
        provider: reported.map((path) => ({
          path,
          scope: instructionScope(path, {
            providerHome: session.providerHome,
            cwd: session.cwd,
          }),
        })),
      }
    : session.instructions
}

/**
 * The app names the modes Ask and Auto; provider flags and persisted values keep
 * their own names.
 */
export function describeApprovalMode(provider: Provider, mode: 'ask' | 'auto'): string {
  // Ask is stated too, so a blank never stands for a mode.
  if (mode !== 'auto') return 'approvals: Ask'
  return providerDescriptor(provider).approval.autoNote
}

/** `…` means not reported, never a guessed default. */
function describeAgent(
  info: AgentInfo | undefined,
  /**
   * Claude reports its model only once a turn starts, so until then the launch's
   * request is shown; a provider report replaces it.
   */
  settings: SessionSettingsDisclosure,
): { label: string; value: string }[] {
  return [
    { label: 'model', value: describeModel(info, settings) },
    { label: 'reasoning', value: describeReasoning(info, settings) },
  ]
}

/**
 * A reported model shows alone; a requested one is marked, because a launch can
 * be rerouted.
 */
function describeModel(info: AgentInfo | undefined, settings: SessionSettingsDisclosure): string {
  if (info?.model) return info.model
  return settings.model === null ? PROVIDER_HAS_NOT_REPORTED : `${settings.model} (requested)`
}

/**
 * A reported effort shows alone; a requested one is marked, because a model may
 * silently downgrade it. Before any turn, the request is the launch's own effort.
 */
function describeReasoning(
  info: AgentInfo | undefined,
  settings: SessionSettingsDisclosure,
): string {
  const effort = info?.reasoningEffort
  if (effort === undefined) {
    return settings.reasoningEffort === null
      ? PROVIDER_HAS_NOT_REPORTED
      : `${settings.reasoningEffort} (requested)`
  }
  return info?.reasoningEffortReported === true ? effort : `${effort} (requested)`
}
