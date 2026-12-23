import { providerAuthPolicies } from '../../providers/index'
import {
  AuthUnavailableError,
  ResumeError,
  type StartRefused,
  folderAPersonMustFixOf,
  spawnNoWaitClearsOf,
  startFailureOf,
  startRefusalOf,
  transientSetupFailureOf,
} from '@brobot2/runtime'
import { aServerNotReached } from '@brobot2/runtime/remote'
import { type Provider, SUPPORTED_PROVIDERS } from '@brobot2/shared'
import { type ToolRefusal, type ToolRefusalPayload, refuseTool } from './refusals'
import { unavailableOn } from '../session-unavailable'

/** A start its server could not be reached for, with what the link said when it said why. */
function theServerWasNotReached(said: string | null) {
  return {
    rail: 'that-server-cannot-be-reached' as const,
    because: 'its-server-was-not-reached',
    ...(said === null ? {} : { linkSaid: said }),
  }
}

/** Whose sentence it is decides who may read it, so it is one or the other. */
function theReasonOf({ said, isOurWords }: StartRefused): {
  readonly providerSaid?: string
  readonly ourReason?: string
} {
  if (said === null) return {}
  return isOurWords ? { ourReason: said } : { providerSaid: said }
}

/** A refused start's reason as a refusal's detail names it. */
const theReasonAsDetail = (refused: ReturnType<typeof theReasonOf>) => ({
  ...(refused.providerSaid !== undefined && { providerSaid: refused.providerSaid }),
  ...(refused.ourReason !== undefined && { said: refused.ourReason }),
})

export function aLaunchThatDidNotStart(error: unknown): {
  readonly rail:
    | 'agent-did-not-start'
    | 'agent-took-too-long-to-start'
    | 'agent-could-not-start-just-now'
    | 'agent-could-not-be-started'
    | 'that-server-cannot-be-reached'
  readonly because: string
  readonly what?:
    'program' | 'folder' | 'provider-refused' | 'sign-in' | 'no-sign-in-to-copy' | 'settings'
  /** The provider's own reason (StartRefused.said); absent when it gave none. */
  readonly providerSaid?: string
  /** The reason, when it is this app's own sentence. */
  readonly ourReason?: string
  /** What a server's link said as it closed. */
  readonly linkSaid?: string
  readonly provider?: Provider
} | null {
  const unreached = aServerNotReached(error)
  if (unreached !== null) return theServerWasNotReached(unreached.said)
  if (error instanceof AuthUnavailableError) {
    const native = providerAuthPolicies[error.provider]?.launchRefusal(error)
    // A computer with no Codex sign-in for a profile to copy is said apart: there is none to renew.
    if (native === 'no-copy') {
      return {
        rail: 'agent-did-not-start',
        because: 'this-computer-has-no-sign-in-to-copy',
        what: 'no-sign-in-to-copy',
        provider: error.provider,
      }
    }
    const settings = native === 'profile'
    return {
      rail: 'agent-did-not-start',
      because: settings ? 'its-provider-settings-are-unusable' : 'its-sign-in-is-unusable',
      what: settings ? 'settings' : 'sign-in',
      provider: error.provider,
    }
  }
  // Read anywhere on the cause chain: the host's refusal wraps the provider's.
  const refused = startRefusalOf(error)
  if (refused !== null) {
    return {
      rail: 'agent-could-not-be-started',
      because: 'its-provider-refused-it',
      what: 'provider-refused',
      ...theReasonOf(refused),
    }
  }
  if (startFailureOf(error) !== null) {
    return { rail: 'agent-did-not-start', because: 'its-provider-could-not-be-started' }
  }
  if (
    SUPPORTED_PROVIDERS.some(
      (provider) => providerAuthPolicies[provider].launchRefusal(error) === 'program',
    )
  ) {
    return {
      rail: 'agent-could-not-be-started',
      because: 'provider-binary-unavailable',
      what: 'program',
    }
  }
  const reason = unavailableOn(error)
  if (reason === 'took-too-long') return { rail: 'agent-took-too-long-to-start', because: reason }
  if (
    reason === 'cancelled' ||
    reason === 'lost-its-place' ||
    reason === 'shutting-down' ||
    reason === 'nothing-names-a-model'
  ) {
    return { rail: 'agent-did-not-start', because: reason }
  }
  // After the classes and reasons, so an error they already name keeps its word.
  const shortage = transientSetupFailureOf(error)
  if (shortage !== null) return { rail: 'agent-could-not-start-just-now', because: shortage }
  const cannotRun = spawnNoWaitClearsOf(error)
  if (cannotRun !== null) {
    return { rail: 'agent-could-not-be-started', because: cannotRun, what: 'program' }
  }
  const folder = folderAPersonMustFixOf(error)
  if (folder !== null) {
    return { rail: 'agent-could-not-be-started', because: folder.code, what: 'folder' }
  }
  return null
}

export function aWakeThatDidNotHappen(error: unknown): {
  readonly rail: ToolRefusal
  readonly because: string
  /** As aLaunchThatDidNotStart's, plus gone-folder, which only a reopen meets. */
  readonly what?:
    | 'program'
    | 'folder'
    | 'gone-folder'
    | 'provider-refused'
    | 'sign-in'
    | 'no-sign-in-to-copy'
    | 'settings'
  readonly providerSaid?: string
  /** As aLaunchThatDidNotStart's. */
  readonly ourReason?: string
  /** What a server's link said as it closed. */
  readonly linkSaid?: string
  readonly provider?: Provider
} | null {
  const unreached = aServerNotReached(error)
  if (unreached !== null) return theServerWasNotReached(unreached.said)
  // First: the launch classifier at the end would give a shortage the launch's word.
  const shortage = transientSetupFailureOf(error)
  if (shortage !== null) {
    return { rail: 'that-conversation-could-not-be-woken-just-now', because: shortage }
  }
  // Read anywhere on the cause chain: the host's refusal wraps the ResumeError.
  const refused = startRefusalOf(error)
  if (refused !== null) {
    return {
      rail: 'that-conversation-could-not-be-resumed',
      because: 'its-provider-refused-it',
      what: 'provider-refused',
      ...theReasonOf(refused),
    }
  }
  // Same answer as the ResumeError arm, for one the host's refusal has wrapped.
  if (startFailureOf(error) !== null) {
    return {
      rail: 'that-conversation-could-not-be-resumed',
      because: 'the-provider-could-not-resume-it',
    }
  }
  // ResumeError's message is the provider's words, so the reason is fixed.
  if (error instanceof ResumeError) {
    return {
      rail: 'that-conversation-could-not-be-resumed',
      because: 'the-provider-could-not-resume-it',
    }
  }
  const reason = unavailableOn(error)
  if (reason === 'cannot-be-reopened' || reason === 'never-started') {
    return { rail: 'that-conversation-could-not-be-resumed', because: reason }
  }
  // Before the launch classifier, which would read the spawn's ENOENT as a missing program.
  if (reason === 'its-folder-is-gone') {
    return { rail: 'that-conversation-could-not-be-resumed', because: reason, what: 'gone-folder' }
  }
  if (reason === 'not-confirmed-stopped' || reason === 'still-closing') {
    return { rail: 'that-conversation-is-still-stopping', because: reason }
  }
  // A start still in flight: the same word message_agent gives one.
  if (reason === 'still-opening')
    return { rail: 'that-conversation-has-not-started', because: reason }
  // A program or folder a person must fix gets the wake's own rail, not the launch's.
  const launch = aLaunchThatDidNotStart(error)
  if (launch?.rail === 'agent-could-not-be-started') {
    return {
      rail: 'that-conversation-could-not-be-resumed',
      because: launch.because,
      ...(launch.what === undefined ? {} : { what: launch.what }),
    }
  }
  return launch
}

/** The rail's own sentence names a program; this one names a folder. */
export const A_FOLDER_COULD_NOT_BE_MADE =
  'that agent\u2019s conversation could not be started, so nothing was sent. Starting it again will not help until a person has looked: BroCrew could not make or write a folder it needs \u2014 the disk refused it, is read-only or full, or a file is in the way. The detail names the error.'

/** The wake rail's sentence names other causes; this one names the program. */
export const A_WAKE_WHOSE_PROGRAM_COULD_NOT_RUN =
  'that conversation could not be started again, so nothing was sent. Sending again will not help until a person has looked: this machine could not run its provider\u2019s program \u2014 it may be missing or not runnable. The detail names the error.'

export const A_WAKE_WHOSE_FOLDER_IS_GONE =
  'that conversation could not be started again, so nothing was sent. Sending again will not help until a person has looked: the folder it ran in is no longer there, and a person has to put it back.'

/** The reason goes in the detail, as the provider's words or this app's, never in this sentence. */
export const A_PROVIDER_REFUSED_THE_START =
  'that agent\u2019s conversation could not be started, so nothing was given. Giving it again will be refused the same way until its cause is changed; the detail gives the reason when there is one. Meanwhile, give the work to another agent or do it yourself.'

export const A_WAKE_ITS_PROVIDER_REFUSED =
  'that conversation could not be started again, so nothing was sent. Sending again will be refused the same way until its cause is changed; the detail gives the reason when there is one. Meanwhile, reach another agent or do it yourself.'

export const A_WAKE_WHOSE_FOLDER_COULD_NOT_BE_MADE =
  'that conversation could not be started again, so nothing was sent. Sending again will not help until a person has looked: BroCrew could not make or write a folder it needs \u2014 the disk refused it, is read-only or full, or a file is in the way. The detail names the error.'

/**
 * How much of a refused start's sentence a row shows: the tool's row keeps 200 characters of
 * `refused (agent-did-not-start): <sentence>`, which leaves the sentence this many.
 */
export const A_REFUSED_ROW_SHOWS = 169

/** The lead comes first so it fits inside what a refused row shows (A_REFUSED_ROW_SHOWS). */
export function aStartItsLoginOrSettingsRefused(
  what: 'sign-in' | 'no-sign-in-to-copy' | 'settings',
  provider: Provider,
  door: 'give' | 'wake',
): string {
  const said = providerAuthPolicies[provider].refusalWords[what] ?? {
    lead: 'Ask a person to check this agent’s provider sign-in or settings.',
    more: '',
  }
  const nothing =
    door === 'give'
      ? 'Nothing was given, and giving it again will not help until then.'
      : 'Nothing was sent, and sending again will not help until then.'
  const meanwhile =
    door === 'give'
      ? 'Meanwhile, give the work to another agent or do it yourself.'
      : 'Meanwhile, reach another agent or do it yourself.'
  return [said.lead, nothing, said.more, meanwhile].filter((part) => part !== '').join(' ')
}

export function aLaunchRefused(
  failed: NonNullable<ReturnType<typeof aLaunchThatDidNotStart>>,
  detail: Readonly<Record<string, unknown>>,
): ToolRefusalPayload {
  if (failed.what === 'provider-refused') {
    return {
      ...refuseTool(failed.rail, { ...detail, ...theReasonAsDetail(failed) }),
      reason: A_PROVIDER_REFUSED_THE_START,
    }
  }
  if (
    (failed.what === 'sign-in' ||
      failed.what === 'no-sign-in-to-copy' ||
      failed.what === 'settings') &&
    failed.provider !== undefined
  ) {
    return {
      ...refuseTool(failed.rail, { ...detail, provider: failed.provider }),
      reason: aStartItsLoginOrSettingsRefused(failed.what, failed.provider, 'give'),
    }
  }
  const refused = refuseTool(
    failed.rail,
    failed.linkSaid === undefined ? detail : { ...detail, linkSaid: failed.linkSaid },
  )
  return failed.what === 'folder' ? { ...refused, reason: A_FOLDER_COULD_NOT_BE_MADE } : refused
}

export function aWakeRefused(
  unwoken: NonNullable<ReturnType<typeof aWakeThatDidNotHappen>>,
  agent: string,
): ToolRefusalPayload {
  if (unwoken.what === 'provider-refused') {
    const { because } = unwoken
    return {
      ...refuseTool(unwoken.rail, { agent, because, ...theReasonAsDetail(unwoken) }),
      reason: A_WAKE_ITS_PROVIDER_REFUSED,
    }
  }
  if (
    (unwoken.what === 'sign-in' ||
      unwoken.what === 'no-sign-in-to-copy' ||
      unwoken.what === 'settings') &&
    unwoken.provider !== undefined
  ) {
    return {
      ...refuseTool(unwoken.rail, {
        agent,
        because: unwoken.because,
        provider: unwoken.provider,
      }),
      reason: aStartItsLoginOrSettingsRefused(unwoken.what, unwoken.provider, 'wake'),
    }
  }
  const refused = refuseTool(unwoken.rail, {
    agent,
    because: unwoken.because,
    ...(unwoken.linkSaid === undefined ? {} : { linkSaid: unwoken.linkSaid }),
  })
  if (unwoken.what === 'program') return { ...refused, reason: A_WAKE_WHOSE_PROGRAM_COULD_NOT_RUN }
  if (unwoken.what === 'folder')
    return { ...refused, reason: A_WAKE_WHOSE_FOLDER_COULD_NOT_BE_MADE }
  if (unwoken.what === 'gone-folder') return { ...refused, reason: A_WAKE_WHOSE_FOLDER_IS_GONE }
  return refused
}
