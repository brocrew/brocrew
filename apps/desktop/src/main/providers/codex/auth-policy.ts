import { refusalWords } from './refusal-words'
import { CodexUnavailableError, NoCodexSignInOnThisComputerError } from '@brobot2/runtime/codex'
import type {
  IdentityHandle,
  IdentityFact,
  ProtocolNotice,
  ProviderAuthPolicy,
} from '@brobot2/runtime/provider-module'

/**
 * Named with the housekeeping, but the turn had begun: the agent slept, or set a goal, which has no
 * line of its own. After the last one the conversation lost turns, and the task may be among them.
 */
const notHousekeeping: ReadonlySet<string> = new Set([
  'sleep',
  'thread/goal/updated',
  'thread/reverted',
])

/**
 * What Codex, and this app at a start, say of themselves and not of the work. Every notice is given
 * its category where it is read, and one of an unknown kind is `unrecognized`.
 */
function housekeeping(event: ProtocolNotice): boolean {
  return (
    event.type === 'unknown' &&
    event.provider === 'codex' &&
    event.category === 'lifecycle' &&
    event.degradedFrom === undefined &&
    event.passing !== true &&
    event.label !== undefined &&
    !notHousekeeping.has(event.label)
  )
}
function tagOf(handle: IdentityHandle): IdentityFact {
  const tag = handle.signInTag?.() ?? null
  return tag === null ? null : { kind: 'tag', tag }
}

export const authPolicy: ProviderAuthPolicy = {
  refusalWords,
  // Every Codex agent on an account shares one sign-in, so a refusal is that account's. Codex's
  // own check reads only the file, so only a sign-in or a working turn ends it.
  remembersRejectedMachineLogin: {
    says: 'Codex refused this sign-in. Sign in again.',
    aCheckEndsIt: false,
  },
  launchRefusal: (error) =>
    error instanceof NoCodexSignInOnThisComputerError
      ? 'no-copy'
      : error instanceof CodexUnavailableError
        ? 'program'
        : null,
  setup: () => null,
  renewedNotice: null,
  identity: { waitsForAccount: false, launch: tagOf, limit: tagOf },
  // No agent holds a copy of its own to replace: a refused sign-in is signed in again.
  copy: {
    carriesAcceptedAfterAccountChange: true,
    continuationNeedsAccount: true,
    outlivesASignInOfItsAccount: true,
  },
  protocol: {
    refusedGive: (event) =>
      housekeeping(event) ||
      (event.type === 'unknown' &&
        event.provider === 'codex' &&
        event.category === 'echo' &&
        event.label === 'userMessage' &&
        event.degradedFrom === undefined &&
        event.passing !== true),
    reopenedGive: (event) =>
      housekeeping(event) ||
      (event.type === 'background_work' &&
        event.source === 'thread/backgroundTerminals/list' &&
        Array.isArray(event.running) &&
        event.running.length === 0 &&
        event.ended === undefined &&
        (event.dropped === undefined || event.dropped === 0) &&
        Object.keys(event).every((key) => ['type', 'source', 'running', 'dropped'].includes(key))),
  },
}
