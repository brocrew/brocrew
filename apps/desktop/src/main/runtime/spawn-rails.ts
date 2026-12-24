import type { MessageRecipientState, ToolOutcome } from '../../shared/tool-outcome'
import type { WhereItCameFrom } from '../../shared/model-choice-contracts'
import { isAbsolute, join, posix } from 'node:path'
import { afterTheHome } from '../../shared/home-spelling'
import type { GivenFolder } from '../../shared/work-folders'
import {
  ProviderConnectionUnavailable,
  type Provider,
  type ProviderConnection,
} from '@brobot2/shared'
import type { ApprovalMode } from '@brobot2/runtime'
import { foldProfileName } from '../../shared/runtime-ipc'
import { DEFAULT_PROFILE_ID, isTheDefaultProfile } from '../../shared/profile-name'
import { theProviderForAnAgentStart, type ItsProvider } from '../../shared/agent-roster'
import { aConversationTitle } from '../../shared/conversation-title'

import type { CallerIdentity } from './conversation-caller'
import type { TellDelivery } from './message-records'
import type { ResourceRefusal } from '../resources/resources'
import type { ModelRefusal } from '../models/model-rails'
import type { SendOverflow } from './send-overflow'
import {
  type AStallAGiveNames,
  type RecentConversation,
  refuse,
  type SpawnRail,
  type SpawnRefusal,
  type SpawnRefusalDetail,
} from './spawn-refusals'
import { type GiveRequest, giveRequestSchema, workRequestRefused } from './give-request'
export {
  type AStallAGiveNames,
  describeRail,
  labelsSaid,
  permanenceOf,
  refuse,
  remedyOf,
  retryableOf,
  SPAWN_RAILS,
  type SpawnRail,
  type SpawnRefusal,
  type SpawnRefusalDetail,
} from './spawn-refusals'
export {
  doneConditionText,
  type GiveRequest,
  giveRequestSchema,
  problemsInItsOwnWords,
  takeOnWorkRequestSchema,
  workBriefText,
  workRequestRefused,
} from './give-request'

/**
 * A refusal is data returned on a successful call, not an error thrown, so an agent can decide
 * what to do next.
 */

export type { RailPermanence } from '../../shared/refusals'

/**
 * `how`: started, switched its pair from this piece on, unchanged, or reached a conversation on
 * another provider than the one whose list judged the choice. `from`: for a start, the model's
 * source.
 */
export interface WhatItRunsOn {
  readonly provider: Provider
  readonly model: string | null
  readonly effort: string | null
  /** True when the provider last reported running the selected effort. */
  readonly effortReported: boolean
  readonly how: 'started' | 'switched' | 'unchanged' | 'another-provider'
  readonly from: WhereItCameFrom | null
  /** Which halves the give itself named, so the answer claims no half it did not. */
  readonly named: { readonly model: boolean; readonly effort: boolean }
}

export interface AdmittedSpawn {
  readonly giverSessionId: string
  /** The giver, as the new conversation's parent; `null` when the new one stands at the top level. */
  readonly parentSessionId: string | null
  readonly profileId: string
  readonly provider: Provider
  /** The folder the give named, or `null`: then the new conversation starts in its profile's home. */
  readonly cwd: string | null
  readonly approvalMode: 'ask' | 'auto'
  /**
   * The giver as an identity. The app itself is never stored, since a slot it commanded would be
   * commandable by everything.
   */
  readonly commandedBy: CallerIdentity | null
}

/**
 * approvalMode is the effective mode: a giver heading back to `ask` does not hand `auto` to a
 * conversation it starts.
 */
export interface GivingConversation {
  readonly sessionId: string
  readonly profileId: string
  readonly provider: Provider
  readonly cwd: string
  readonly approvalMode: ApprovalMode
}

/**
 * A piece the caller holds: its root, or an open piece given to it or taken on. A give can hang
 * only under one of these.
 */
export interface HeldPiece {
  readonly piece: string
  readonly label: string
  /** Whether it is the caller's own root rather than a piece given to it or taken on. */
  readonly root: boolean
  /** The conversation that gave it; `null` for its root or a piece it took on for a person. */
  readonly giver: string | null
  /**
   * Whether its brief has reached the caller: the root always has; a piece has unless its give
   * still waits to be sent.
   */
  readonly received: boolean
}

export interface GiveFacts {
  /** The caller conversation, including a stopping process; resolved before admission. */
  readonly giver: () => GivingConversation
  /** Its root and held pieces in order, including whether each brief has reached it. */
  readonly held: (giver: string) => readonly HeldPiece[]
  /** The piece the open turn drives, or null. */
  readonly drivenByTheTurn: () => string | null
  readonly agentExists: (profileSlug: string) => boolean
  /** The conversation an address names, its agent and the provider it runs on; `null` if none. */
  readonly conversationAt: (address: string) => AddressedConversation | null
  readonly needsStartChoice?: (conversation: string) => boolean
  /** The giver's recent conversations with that agent, a page at most. */
  readonly recentWith: (profileSlug: string) => {
    readonly rows: readonly RecentConversation[]
    readonly more: boolean
  }
  readonly connectionNamed?: (
    requested: string,
    named: Provider | null,
    preferred: Provider | null,
    reader?: string,
  ) => ProviderConnection
  /** Why a give naming `connectionId` cannot go to a conversation that has started, or `null`. */
  readonly whyItKeepsItsConnection?: (conversation: string, connectionId: string) => string | null
  /** Whether a give to `profileSlug` reaches a service, and how ({@link ServiceAtAGive}). */
  readonly serviceAt: (profileSlug: string) => ServiceAtAGive
  /** The provider the TARGET agent runs on, and what says so (`theProviderOfAnAgent`). */
  readonly itsProvider: (profileSlug: string) => ItsProvider
  /**
   * The provider whose list alone holds the model the give names, read before the give's stretch;
   * `null` when it names none, or more or fewer than one list holds it.
   */
  readonly theNamedModelsProvider: () => Provider | null
  readonly serviceModels?: () => readonly string[]
  /** On a server connection the folder is read there, not on this Mac's disk. */
  readonly checkFolder: (
    path: string,
    connectionId?: string,
  ) => { ok: true; path: string } | { ok: false; reason: string }
}

interface AddressedConversation {
  readonly conversation: string
  readonly profileId: string
  /** `null` for a conversation recorded before its provider was. */
  readonly provider: Provider | null
}

/**
 * A give's target: `normal` for an agent that is not a service, `queue-not-owned` when this app
 * does not own the service queue, `unknown` if its kind can't be told; else its one
 * conversation and its fixed provider, or the provider on which a first conversation is recorded.
 */
export type ServiceAtAGive =
  | { readonly is: 'normal' | 'queue-not-owned' | 'unknown'; readonly why?: string }
  | {
      readonly is: 'service'
      readonly conversation: string | null
      readonly provider: Provider | null
    }

/** admitGive's answer; a start carries its plan. */
export type GiveAdmission =
  | { readonly ok: false; readonly refusal: SpawnRefusal }
  | {
      readonly ok: true
      readonly asked: GiveRequest
      readonly giver: string
      readonly under: HeldPiece
      readonly goes:
        | {
            readonly to: 'the-one-it-has'
            readonly conversation: string
            /**
             * The named folder, checked, granted to that conversation for this piece; null if none
             * named or unusable.
             */
            readonly grant: string | null
            /** Why the named folder was not granted; it never refuses the give. */
            readonly notGranted: string | null
          }
        | {
            readonly to: 'a-new-conversation'
            readonly start: AdmittedSpawn
            /** The job's name, written as the new conversation's first title. */
            readonly title: string
          }
        | {
            /** A service: the piece is queued on its one conversation, recorded first if none. */
            readonly to: 'a-service'
            readonly conversation: string | null
            readonly profileId: string
            /** The provider its first give records its conversation on; `null` once it has one. */
            readonly provider: Provider | null
            readonly grant: string | null
            readonly notGranted: string | null
          }
    }

/** A refusal resolves as a value, not a thrown error. */
export type GiveOutcome = ToolOutcome<
  {
    readonly piece: string
    readonly label: string
    readonly targetKind: 'new' | 'continued'
    /** When the continued conversation was last active, read before this give; absent for a new one. */
    readonly lastActiveAt?: number | null
    /** The conversation the brief reached, after any replacement, not the one looked up. */
    readonly owner: string
    /** The conversation the lookup found or the start made, before any replacement. */
    readonly found: string
    readonly profile: string
    /** `sent` as the owner's turn now, or `held` until its turn ends. */
    readonly delivery: Exclude<TellDelivery, 'not-delivered'>
    readonly runsOn: WhatItRunsOn
    /** The folder the new conversation works in, when this give started one. */
    readonly startedIn: string | null
    /**
     * The named folder as used: the new conversation's working folder or a grant on the one it has;
     * null if not used.
     */
    readonly givenFolder: GivenFolder | null
    /** Why a folder named for an existing conversation was not granted, or null. */
    readonly folderNotGranted: string | null
    /**
     * `already`: the conversation runs auto; else the provider says whether a grant lets it write
     * (`writes`) or only read (`reads`) there without asking.
     */
    readonly grantReach: 'writes' | 'reads' | 'already' | null
    readonly inputs: readonly { readonly resource: string; readonly name: string }[]
    readonly overflow?: readonly SendOverflow[]
    /** How many open pieces are ahead of it at the service it was queued on; absent for no service. */
    readonly queuedBehind?: number
    readonly recipientState: MessageRecipientState
    /** When the piece being worked on at that service stalled, while it stays stalled. */
    readonly queueStalledAt?: number
    /** The giver's stalled pieces in the conversation it went to, with why. */
    readonly stalled?: readonly AStallAGiveNames[]
  },
  /** Model and resource refusals come after admitGive, before any row is written or brief sent. */
  SpawnRefusal | ResourceRefusal | ModelRefusal
>

/**
 * The provider to use when the connection does not identify one: the explicit provider, the
 * provider of the named model, or the agent's provider with the giver's as a fallback.
 */
export function theProviderAStartRunsOn(
  asked: Pick<GiveRequest, 'profile' | 'provider'>,
  /** Whether that agent exists. */
  known: boolean,
  giving: Pick<GivingConversation, 'provider'>,
  facts: Pick<GiveFacts, 'itsProvider'>,
  /** {@link GiveFacts.theNamedModelsProvider}'s answer. */
  theNamedModels: Provider | null,
): Provider | null {
  if (asked.provider !== undefined) return asked.provider
  if (theNamedModels !== null) return theNamedModels
  if (!known) return giving.provider
  return theProviderForAnAgentStart(facts.itsProvider(asked.profile), () => giving.provider)
}

/**
 * A relative folder is read from the giver's folder, since checkCwd would resolve it against this
 * process's cwd (`/` when packaged); `~` and absolute paths pass through. A giver on a server has a
 * Linux folder, also when the app runs on Windows.
 */
function placedFrom(folder: string, giversFolder: string): string {
  const spelled = folder.trim()
  const joined = giversFolder.startsWith('/') ? posix.join : join
  return spelled !== '' && !isAbsolute(spelled) && afterTheHome(spelled, process.platform) === null
    ? joined(giversFolder, spelled)
    : folder
}

/**
 * Synchronous; the host awaits nothing from here until a start reserves its slot, so two gives
 * in one tick (parallel tool calls) find one conversation.
 */
export function missingStartChoices(asked: {
  connectionId?: string
  model?: string
}): NonNullable<SpawnRefusalDetail['missing']> {
  return [
    ...(asked.connectionId === undefined ? (['connectionId'] as const) : []),
    ...(asked.model === undefined ? (['model'] as const) : []),
  ]
}

export function admitGive(request: unknown, by: CallerIdentity, facts: GiveFacts): GiveAdmission {
  const no = (
    rail: SpawnRail,
    detail: SpawnRefusalDetail = {},
    reason?: string,
  ): GiveAdmission => ({
    ok: false,
    refusal: { ...refuse(rail, detail), ...(reason === undefined ? {} : { reason }) },
  })

  const parsed = giveRequestSchema.safeParse(request)
  if (!parsed.success) {
    const takes = Object.keys(giveRequestSchema.shape)
    return no('malformed-request', workRequestRefused(parsed.error.issues, request, takes))
  }
  const asked = parsed.data
  if (asked.top_level === true && (asked.to !== 'new' || !isTheDefaultProfile(asked.profile))) {
    const issue = {
      code: 'custom' as const,
      path: ['top_level'],
      message: `only with to: "new" and profile ${DEFAULT_PROFILE_ID}`,
      input: true,
    }
    return no(
      'malformed-request',
      workRequestRefused([issue], request, Object.keys(giveRequestSchema.shape)),
    )
  }
  const giving = facts.giver()

  // Only the caller's own pieces: a piece never changes owner.
  const held = facts.held(giving.sessionId)
  let under: HeldPiece
  if (asked.under !== undefined) {
    const named = held.find((one) => one.piece === asked.under || one.label === asked.under)
    if (named === undefined) return no('no-piece-you-hold-by-that-name', { piece: asked.under })
    under = named
  } else {
    // Unnamed: the piece the turn drives, else the one received non-root piece, else the root when
    // none is received. Several received is ambiguous and names them.
    const received = held.filter((one) => !one.root && one.received)
    const drives = facts.drivenByTheTurn()
    const driven = drives === null ? undefined : held.find((one) => one.piece === drives)
    const inferred =
      driven ??
      (received.length === 1
        ? received[0]
        : received.length > 1
          ? undefined
          : held.find((one) => one.root))
    if (inferred === undefined) {
      const choices = received.length > 1 ? received : held
      return choices.length === 0
        ? no('no-piece-to-give-from')
        : no('name-the-piece-you-give-from', { held: choices.map((one) => one.label) })
    }
    under = inferred
  }

  const resolveConnection = (
    provider: Provider | null,
    preferred: Provider | null = null,
  ): ToolOutcome<{ provider: Provider | null }, SpawnRefusal> => {
    const requested = asked.connectionId
    if (requested === undefined) return { ok: true, provider: null }
    try {
      const connection = facts.connectionNamed?.(requested, provider, preferred)
      if (connection !== undefined) asked.connectionId = connection.id
      return { ok: true, provider: connection?.provider ?? null }
    } catch (error) {
      if (!(error instanceof ProviderConnectionUnavailable)) throw error
      return refusedConnection(error)
    }
  }

  const refusedConnection = (error: {
    readonly message: string
  }): { readonly ok: false; readonly refusal: SpawnRefusal } => ({
    ok: false,
    refusal: {
      ...refuse('malformed-request', { problems: [error.message] }),
      reason: error.message,
    },
  })

  /** A give naming another connection for a conversation that has started is refused. */
  const refusedMove = (
    conversation: string,
  ): { readonly ok: false; readonly refusal: SpawnRefusal } | null => {
    if (asked.connectionId === undefined || facts.needsStartChoice?.(conversation)) return null
    const why = facts.whyItKeepsItsConnection?.(conversation, asked.connectionId) ?? null
    return why === null ? null : refusedConnection({ message: why })
  }

  const unnamedChoices = (continuing = false): SpawnRefusalDetail | null => {
    const missing = missingStartChoices(asked)
    return missing.length === 0
      ? null
      : {
          missing,
          ...(continuing ? { continuing: true } : {}),
        }
  }

  const service = facts.serviceAt(asked.profile)
  if (service?.is === 'queue-not-owned')
    return no('service-queue-not-owned', { profileId: asked.profile })
  if (service?.is === 'unknown')
    return no('its-kind-is-unknown', {
      profileId: asked.profile,
      ...(service.why ? { executionProblem: service.why } : {}),
    })
  if (service?.is === 'service') {
    const first = service.conversation === null
    const firstConnection = first
      ? resolveConnection(asked.provider ?? null, service.provider)
      : null
    const provider = (firstConnection?.ok ? firstConnection.provider : null) ?? service.provider
    const requestedProvider = asked.provider ?? facts.theNamedModelsProvider()
    if (requestedProvider != null && provider !== null && requestedProvider !== provider) {
      return no('service-provider-is-fixed', {
        profileId: asked.profile,
        provider,
        choices: facts.serviceModels?.() ?? [],
      })
    }
    if (
      asked.to !== undefined &&
      (asked.to === 'new' ||
        first ||
        facts.conversationAt(asked.to)?.conversation !== service.conversation)
    ) {
      return no('a-service-has-one-conversation', { profileId: asked.profile })
    }
    const connection = firstConnection ?? resolveConnection(service.provider ?? giving.provider)
    if (!connection.ok) return connection
    const stays = service.conversation === null ? null : refusedMove(service.conversation)
    if (stays !== null) return stays
    if (
      first ||
      (service.conversation !== null && facts.needsStartChoice?.(service.conversation))
    ) {
      const unnamed = unnamedChoices(!first)
      if (unnamed !== null) return no('name-the-connection-and-model', unnamed)
    }
    if (first && provider === null) {
      const its = facts.itsProvider(asked.profile)
      return no('its-provider-is-not-chosen', {
        profileId: asked.profile,
        ...(its.from === 'its-conversations-differ' ? { startedOn: its.startedOn } : {}),
      })
    }
    const named = asked.folder?.trim() ?? ''
    const checked =
      named === '' ? null : facts.checkFolder(placedFrom(named, giving.cwd), asked.connectionId)
    const grant = checked?.ok === true ? checked.path : null
    const notGranted = checked !== null && !checked.ok ? checked.reason : null
    return {
      ok: true,
      asked,
      giver: giving.sessionId,
      under,
      goes: {
        to: 'a-service',
        conversation: service.conversation,
        profileId: foldProfileName(asked.profile),
        provider: first ? provider : null,
        grant,
        notGranted,
      },
    }
  }

  const known = facts.agentExists(asked.profile)
  if (!known) return no('no-such-profile', { profileId: asked.profile })
  if (asked.to === undefined) {
    const recent = facts.recentWith(asked.profile)
    return no('name-the-conversation', {
      profileId: asked.profile,
      recent: recent.rows,
      more: recent.more,
    })
  }
  if (asked.to !== 'new') {
    const at = facts.conversationAt(asked.to)
    if (at === null) return no('no-conversation-by-that-address', { address: asked.to })
    if (foldProfileName(at.profileId) !== foldProfileName(asked.profile)) {
      return no('not-that-agents-conversation', {
        address: asked.to,
        profileId: asked.profile,
        ownerProfile: at.profileId,
      })
    }
    const requested = asked.provider ?? facts.theNamedModelsProvider()
    if (requested !== null && at.provider !== null && requested !== at.provider) {
      return no('its-provider-is-fixed', {
        address: asked.to,
        provider: at.provider,
        requestedProvider: requested,
      })
    }
    const connection = resolveConnection(at.provider ?? giving.provider)
    if (!connection.ok) return connection
    const stays = refusedMove(at.conversation)
    if (stays !== null) return stays
    if (facts.needsStartChoice?.(at.conversation)) {
      const unnamed = unnamedChoices(true)
      if (unnamed !== null) return no('name-the-connection-and-model', unnamed)
    }
    // An unusable folder adds no grant and does not refuse the give.
    let grant: string | null = null
    let notGranted: string | null = null
    if (asked.folder !== undefined && asked.folder.trim() !== '') {
      const folder = facts.checkFolder(placedFrom(asked.folder, giving.cwd))
      if (folder.ok) grant = folder.path
      else notGranted = folder.reason
    }
    return {
      ok: true,
      asked,
      giver: giving.sessionId,
      under,
      goes: { to: 'the-one-it-has', conversation: at.conversation, grant, notGranted },
    }
  }
  const title = aConversationTitle(asked.conversation_title)
  if (title === null) return no('conversation-title-needed')
  const preferred = theProviderAStartRunsOn(
    asked,
    known,
    giving,
    facts,
    facts.theNamedModelsProvider(),
  )
  const connection = resolveConnection(asked.provider ?? null, preferred)
  if (!connection.ok) return connection
  const unnamed = unnamedChoices()
  if (unnamed !== null) return no('name-the-connection-and-model', unnamed)
  const provider = connection.provider ?? preferred

  const approvalMode = giving.approvalMode

  if (provider === null) {
    const its = facts.itsProvider(asked.profile)
    return no('its-provider-is-not-chosen', {
      profileId: asked.profile,
      ...(its.from === 'its-conversations-differ' ? { startedOn: its.startedOn } : {}),
    })
  }

  // Checked last. A blank folder counts as none; none starts the conversation in its profile's
  // home.
  let cwd: string | null = null
  if (asked.folder !== undefined && asked.folder.trim() !== '') {
    const folder = facts.checkFolder(placedFrom(asked.folder, giving.cwd), asked.connectionId)
    if (!folder.ok) return no('folder-unusable', { folderReason: folder.reason })
    cwd = folder.path
  }

  const start: AdmittedSpawn = {
    giverSessionId: giving.sessionId,
    // A lasting area's conversation stands at the top level, with a root of its own; the task
    // still names this giver.
    parentSessionId: asked.top_level === true ? null : giving.sessionId,
    profileId: asked.profile,
    provider,
    cwd,
    approvalMode,
    commandedBy: by,
  }
  return {
    ok: true,
    asked,
    giver: giving.sessionId,
    under,
    goes: {
      to: 'a-new-conversation',
      start,
      title,
    },
  }
}
