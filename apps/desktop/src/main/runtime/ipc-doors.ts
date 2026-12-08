import type { RuntimeCommandKind } from '../../shared/runtime-ipc'
import type { RuntimeEventSink } from './runtime-host'

// These commands answer without the database, or refuse a quit in their own words.
const ANSWERED_DURING_A_QUIT: ReadonlySet<RuntimeCommandKind> = new Set([
  'capabilities',
  'providerCatalogue',
  'profiles',
  'stopLooking',
  'providerUsage',
  'checkProviderAuth',
  'reprovisionProviderHomes',
  'reprovisionProviderAuth',
  'signInProvider',
  'cancelProviderSignIn',
  'createSession',
  'currentEpoch',
])

export function refusedDuringAQuit(kind: RuntimeCommandKind): string {
  return `BroCrew is shutting down, so ${kind} was not asked of its database`
}

export function noPersonBehindIt(kind: RuntimeCommandKind): string {
  const does = WHAT_A_PERSONS_VERB_DOES[kind] ?? 'changes what agents are allowed to do'
  return `${kind} ${does}, so it is refused unless a person is asking`
}

const WHAT_A_PERSONS_VERB_DOES: Partial<Record<RuntimeCommandKind, string>> = {
  agentIdentities: 'reads every agent and what each may do',
  agentInstructions: 'reads an agent’s own instructions',
  agentMethods: 'reads saved methods',
  agentMethodBody: 'reads a saved method',
  agentMethodChanges: 'reads saved-method history',
  agentOwnNotes: 'reads an agent’s own notes',
  agentOwnNotesUnread: 'reads unread own-notes changes',
  agentRulesUnread: 'reads unread standing-rule changes',
  undoAgentRules: 'undoes the latest standing-rule change',
  agentMemory: 'reads an agent’s own memory',
  agentModelAndEffort: 'reads the model an agent starts on',
  modelList: 'reads the models a provider offers',
  providerLaunchChoices: 'reads a provider’s readiness and launch choices',
  resolveProviderLaunch: 'reads the provider a launch resolves to',
  whatThisAgentWasGiven:
    'reads everything an agent was given: its instructions, its tools and its memory',
  whatTheModelGot: 'reads a message as the model got it, with the agent’s own instructions',
  instructAgent: 'changes an agent’s own instructions',
  decideInstruction: 'approves or declines rules proposed for an agent',
}

/** Throw {@link noPersonBehindIt} unless the channel this arrived on declares a person behind it. */
function requireAPerson(sink: RuntimeEventSink, kind: RuntimeCommandKind): void {
  if (!sink.aPersonIsBehindIt) throw new Error(noPersonBehindIt(kind))
}

export { ANSWERED_DURING_A_QUIT, requireAPerson }
