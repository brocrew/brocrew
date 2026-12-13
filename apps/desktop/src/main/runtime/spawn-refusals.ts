/**
 * A give's refusals: the closed list of rails, each one's permanence and remedy, and the
 * sentence a refusal says.
 */
import type { TaskStallCause } from '../../shared/task-contracts'
import { type Provider } from '@brobot2/shared'
import { PROVIDER_NAME } from '../../shared/runtime-ipc'
import { type StartedOn } from '../../shared/agent-roster'
import type { RailPermanence, RefusalRemedy } from '../../shared/refusals'

/** SpawnRail derives from this list, so no rail can exist outside the list a test walks. */
export const SPAWN_RAILS = [
  /**
   * The request did not parse (the schema is strict, so an unknown key refuses rather than
   * being stripped), or its connection cannot be used.
   */
  'malformed-request',
  /** The caller holds no piece to give under. */
  'no-piece-to-give-from',
  /** It named no piece and none could be inferred; the detail lists the candidates. */
  'name-the-piece-you-give-from',
  /**
   * The named piece is not one it holds (unknown, closed or someone else's). One answer for
   * all three, so the reply does not reveal which pieces exist.
   */
  'no-piece-you-hold-by-that-name',
  /** This app does not own the queue for the requested service. */
  'service-queue-not-owned',
  /** Whether the agent is a service can't be told, and a service may be at stake. */
  'its-kind-is-unknown',
  'service-provider-is-fixed',
  /** A give to a normal agent named no conversation: `to` is "new" or an address. */
  'name-the-conversation',
  /** `to` named an address no conversation answers to. */
  'no-conversation-by-that-address',
  /** `to` named a conversation of another agent than `profile`. */
  'not-that-agents-conversation',
  /** The addressed conversation runs on another provider; a conversation keeps its provider. */
  'its-provider-is-fixed',
  /** A give to "new" named no conversation_title. */
  'conversation-title-needed',
  /** A service has one conversation, so a give to it names no other. */
  'a-service-has-one-conversation',
  /** No agent by that name; the sentence names list_profiles and create_agent. */
  'no-such-profile',
  /** The agent has no provider saved and none can be inferred, so a person must choose one. */
  'its-provider-is-not-chosen',
  /** A new conversation named no connection, or no model; the detail lists the choices. */
  'name-the-connection-and-model',
  /**
   * The folder a new conversation would work in failed the folder check. Only a start is
   * refused; for an existing conversation or a service, a bad folder just adds no grant.
   */
  'folder-unusable',
] as const

export type SpawnRail = (typeof SPAWN_RAILS)[number]

/**
 * One table, so permanence and retryable cannot disagree: retryableOf derives one from the
 * other.
 */
const PERMANENCE: Readonly<Record<SpawnRail, RailPermanence>> = {
  'malformed-request': 'permanent',
  // Permanent because the act is naming a held piece; a later turn may infer one, but waiting
  // is not the act.
  'no-piece-to-give-from': 'permanent',
  'name-the-piece-you-give-from': 'permanent',
  'no-piece-you-hold-by-that-name': 'permanent',
  'service-queue-not-owned': 'until-a-person-changes-it',
  'its-kind-is-unknown': 'until-a-person-changes-it',
  'service-provider-is-fixed': 'permanent',
  'name-the-conversation': 'permanent',
  'no-conversation-by-that-address': 'permanent',
  'not-that-agents-conversation': 'permanent',
  'its-provider-is-fixed': 'permanent',
  'conversation-title-needed': 'permanent',
  'a-service-has-one-conversation': 'permanent',
  'no-such-profile': 'permanent',
  'its-provider-is-not-chosen': 'until-a-person-changes-it',
  'name-the-connection-and-model': 'permanent',
  'folder-unusable': 'until-a-person-changes-it',
}

export function permanenceOf(rail: SpawnRail): RailPermanence {
  return PERMANENCE[rail]
}

/** Only while-this-holds is retryable; until-a-person-changes-it does not clear by itself. */
export function retryableOf(rail: SpawnRail): boolean {
  return permanenceOf(rail) === 'while-this-holds'
}

/** Exhaustive, so a new rail does not compile until its remedy is decided. */
const REMEDY: Readonly<Record<SpawnRail, RefusalRemedy | null>> = {
  'malformed-request': null,
  'no-piece-to-give-from': null,
  'name-the-piece-you-give-from': null,
  'no-piece-you-hold-by-that-name': null,
  'service-queue-not-owned': null,
  'its-kind-is-unknown': null,
  'service-provider-is-fixed': null,
  'name-the-conversation': null,
  'no-conversation-by-that-address': null,
  'not-that-agents-conversation': null,
  'its-provider-is-fixed': null,
  'conversation-title-needed': null,
  'a-service-has-one-conversation': null,
  'no-such-profile': null,
  'its-provider-is-not-chosen': null,
  'name-the-connection-and-model': null,
  'folder-unusable': null,
}

export function remedyOf(rail: SpawnRail): RefusalRemedy | null {
  return REMEDY[rail]
}

/**
 * Facts a refusal states beyond its rail, as data, so nothing has to be parsed back out of
 * the sentence.
 */
export interface SpawnRefusalDetail {
  profileId?: string
  executionProblem?: string
  /** The piece the caller named, as it spelled it — echoed back, never what the app found. */
  piece?: string
  /** name-the-piece-you-give-from: the candidate pieces' labels. */
  held?: readonly string[]
  /** The provider the service or the addressed conversation is fixed to. */
  provider?: Provider
  requestedProvider?: Provider
  choices?: readonly string[]
  creatingService?: true
  continuing?: true
  sendingMessage?: true
  /** `name-the-connection-and-model` — what was left out, and the connections and models to choose from. */
  missing?: readonly ('connectionId' | 'model')[]
  connections?: readonly string[]
  models?: readonly string[]
  modelListProblems?: readonly string[]
  /** `its-provider-is-not-chosen` — how many of its conversations started on each provider. */
  startedOn?: StartedOn
  /** The address `to` named. */
  address?: string
  /** `not-that-agents-conversation` — the agent the addressed conversation belongs to. */
  ownerProfile?: string
  /** `name-the-conversation` — the giver's most recent conversations with that agent, newest first. */
  recent?: readonly RecentConversation[]
  /** `name-the-conversation` — whether it has more such conversations than `recent` lists. */
  more?: boolean
  /** folder-unusable: the folder check's reason. */
  folderReason?: string
  /** `malformed-request`'s parse failure, flattened to something a caller can act on. */
  problems?: readonly string[]
  /**
   * malformed-request: the unknown fields as the caller spelled them. With these present, the
   * refusal row records none of the problems.
   */
  unknownFields?: readonly string[]
}

/** A refusal, returned as a payload rather than thrown. */
export interface SpawnRefusal {
  readonly rail: SpawnRail
  readonly permanence: RailPermanence
  readonly retryable: boolean
  readonly reason: string
  /** The remedy as one of REFUSAL_REMEDIES, or null. */
  readonly remedy: RefusalRemedy | null
  readonly detail: SpawnRefusalDetail
}

/** E.g. `W1.2, W1.3 and W1.5`, in the order given; `?` when empty. */
export const labelsSaid = (labels: readonly string[] | undefined): string => {
  const all = labels ?? []
  if (all.length <= 1) return all[0] ?? '?'
  return `${all.slice(0, -1).join(', ')} and ${String(all[all.length - 1])}`
}

/** A piece of the giver's that stalled in the conversation a give found, and why. */
export interface AStallAGiveNames {
  readonly label: string
  readonly cause: TaskStallCause
}

/** The sentence for each rail. It names pieces by label, never by session id. */
export function describeRail(rail: SpawnRail, detail: SpawnRefusalDetail = {}): string {
  switch (rail) {
    case 'malformed-request':
      return (
        'This request could not be read, so nothing was given. Send exactly the fields this tool ' +
        'documents — an unrecognised one is refused rather than ignored, because a request that ' +
        'half-arrives gives an agent something else.'
      )
    case 'no-piece-to-give-from':
      return 'Do the work here until you hold a piece; list_tasks shows your board. You hold no open piece that has reached you, so there is nothing to hang this under and nothing was given.'
    case 'name-the-piece-you-give-from':
      return `Say which of your pieces this is for (${labelsSaid(detail.held)}): give again naming it as under.`
    case 'no-piece-you-hold-by-that-name':
      return 'You hold no open piece by that name, so nothing was given. list_tasks names what you hold.'
    case 'service-queue-not-owned':
      return 'this app may be open twice. Ask the person with request_action to close any other BroCrew instance using this workspace and reopen this one, or give the work to another agent.'
    case 'its-kind-is-unknown':
      if (detail.executionProblem) return `Not sent: ${detail.executionProblem}`
      return `Not sent: the services list can’t be read. Give the work to another agent, or ask a person; this app can’t tell whether “${detail.profileId ?? '?'}” is a service.`
    case 'name-the-conversation': {
      const recent = (detail.recent ?? []).map(
        (one) => `${one.address}${one.title === null ? '' : ` · ${one.title}`}`,
      )
      const listed =
        recent.length === 0
          ? ` You have no conversation with “${detail.profileId ?? '?'}” yet.`
          : ` Your recent conversations with “${detail.profileId ?? '?'}”: ${recent.join('; ')}${detail.more === true ? '; and more (search finds the rest)' : ''}.`
      return `Not sent: say which conversation this goes to. Give it again with to: "new" for a new job, or to: a conversation's address to continue its job.${listed}`
    }
    case 'no-conversation-by-that-address':
      return `Not sent: no conversation has the address ${detail.address ?? '?'}. list_agents lists conversations; to: "new" starts one.`
    case 'not-that-agents-conversation':
      return `Not sent: ${detail.address ?? '?'} is a conversation of “${detail.ownerProfile ?? '?'}”, not of “${detail.profileId ?? '?'}”.`
    case 'its-provider-is-fixed':
      return `Not sent: conversation ${detail.address ?? '?'} runs on ${detail.provider === undefined ? 'another provider' : PROVIDER_NAME[detail.provider]} and keeps it. To use ${detail.requestedProvider === undefined ? 'another provider' : PROVIDER_NAME[detail.requestedProvider]}, give with to: "new" and a brief pointing at ${detail.address ?? 'that conversation'}.`
    case 'conversation-title-needed':
      return 'Not sent: a new conversation needs conversation_title, naming the job.'
    case 'a-service-has-one-conversation':
      return `Not sent: ${detail.profileId ?? '?'} has one service conversation. Use its address or omit to.`
    case 'no-such-profile':
      return `Not sent: no agent is called ${detail.profileId ?? '?'}. list_profiles names them; create_agent makes one.`
    case 'service-provider-is-fixed':
      return (
        `“${detail.profileId ?? '?'}” is a service with one conversation on ${detail.provider === undefined ? 'its provider' : PROVIDER_NAME[detail.provider]}. ` +
        `Give it work on that provider; its models are ${(detail.choices ?? []).join(', ') || 'not available right now'}. ` +
        'A service cannot take a second provider.'
      )
    case 'its-provider-is-not-chosen': {
      const on = Object.entries(detail.startedOn ?? {})
        .filter(([, started]) => started > 0)
        .map(([provider, started]) => `${PROVIDER_NAME[provider as Provider]} (${String(started)})`)
        .join(' and ')
      return on === ''
        ? `Ask a person to choose a provider for “${detail.profileId ?? '?'}” on its sheet, or give ` +
            'the work to another agent: it has no provider saved and no conversation yet, so ' +
            'nothing was given.'
        : `Ask a person to choose a provider for “${detail.profileId ?? '?'}” on its sheet, or give ` +
            `the work to another agent: it has no provider saved and its conversations ran on ` +
            `${on}, so nothing was given.`
    }
    case 'name-the-connection-and-model': {
      const left = (detail.missing ?? ['connectionId', 'model']).join(' and ')
      const connections = (detail.connections ?? []).join('; ')
      const models = (detail.models ?? []).join(' · ')
      const modelListProblems = (detail.modelListProblems ?? []).join(' ')
      const retry =
        detail.creatingService === true
          ? 'call create_agent'
          : detail.sendingMessage === true
            ? 'send'
            : 'give'
      const where = detail.continuing === true ? 'this conversation' : 'a new conversation'
      return (
        `Not sent: name the ${left} for ${where}. Nothing starts on a default, so ${retry} again with ` +
        `${left} set.` +
        (connections === '' ? '' : ` Connections: ${connections}.`) +
        (models === '' ? '' : ` Models, as last read: ${models}.`) +
        (modelListProblems === '' ? '' : ` ${modelListProblems}`)
      )
    }
    case 'folder-unusable':
      return `The folder a new conversation would work in cannot be used, and only a person can make it right. What is wrong with it: ${detail.folderReason ?? 'no reason given'}.`
  }
}

/** Build the whole payload from the rail and its policy facts, so those fields cannot drift apart. */
export function refuse(rail: SpawnRail, detail: SpawnRefusalDetail = {}): SpawnRefusal {
  return {
    rail,
    permanence: permanenceOf(rail),
    retryable: retryableOf(rail),
    reason: describeRail(rail, detail),
    remedy: remedyOf(rail),
    detail,
  }
}

/** One of the giver's recent conversations with an agent, as a refusal lists it. */
export interface RecentConversation {
  readonly address: string
  readonly title: string | null
}
