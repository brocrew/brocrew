import { foldProfileName } from '../../../shared/identity'
import {
  kindOf,
  type ProfileExecution,
  type ProfileExecutionRead,
} from '../../profile-execution-file'
import type { ServiceAtAGive, WhatItRunsOn } from '../spawn-rails'
<<<<<<< 22b090dd187313cabf0af2ca11f90b2d15a3ca12
import type { Provider } from '@brobot2/shared'
import type { AgentModelChoice, ModelAndEffort } from '../../../shared/model-choice-contracts'
=======
import { additionalConnectionId, type Provider } from '@brobot2/shared'
import type {
  AgentModelChoice,
  ModelAndEffort,
  SelectedModel,
} from '../../../shared/model-choice-contracts'
>>>>>>> 05db785730d7440443a8fa75df7fe8aca15feff8
import { agentName, type RuntimeChangeMessage } from '../../../shared/runtime-ipc'
import type { ThePieceWrittenDown } from '../message-records'
import { onItsWayOut, type SessionSlot } from './session-slot'
import { errorMessage } from '@brobot2/runtime/wire-values'
import {
  type Caller,
  THE_APP_ITSELF,
  agentCallerId,
  sessionSpeakingAs,
} from '../conversation-caller'
import type { QueuedMessage } from '../queued-message'
import { whoseWordsTheseAre } from './whose-words'
import type { QueuedMessageEvent, UnqueuedMessageEvent } from '../../../shared/conversation-events'
import type { HostedSession } from './hosted-session'
import type { PieceRow } from '../../../shared/task-contracts'
import { rowsUnreadOnce } from '../../../shared/rows-unread'
import { TASK_IS_OPEN } from '../../../shared/work-report-contracts'
import type { WorkRow, NewSessionRecord } from '../../db/session-store'
import type { IntoItsLedger } from './deliveries'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { ItsProvider } from '../../../shared/agent-roster'
import type { LaunchRegistry } from '../launch-registry'
import type { ModelCatalogues } from '../../connections/catalogues'
import type { TurnOrigin } from '../turn-origin'
import type { AgentKnowledgeAndSettings } from './agent-knowledge-and-settings'

/** The live RuntimeHost state and operations these doors use. */
interface ServiceConversationsHost {
  appendIntoItsLedger(sessionId: string, row: IntoItsLedger): boolean
  arrivals(): Map<string, Promise<void>>
  deps(): Pick<
    RuntimeHostDeps,
    'connectionFor' | 'newSessionId' | 'profileExecution' | 'resolveCwd' | 'store'
  >
  freshConnectionId(
    provider: Provider,
    profile: string,
    requested: string | undefined,
  ): string | undefined
  flushQueued(session: HostedSession): void
  freeForItsNextPiece(session: HostedSession): boolean
  heldAtAStop(): Map<string, QueuedMessage[]>
  itIsAService(conversation: string): boolean
  keptStopped(conversation: string): boolean
  itsProvider(profileSlug: string): ItsProvider
  keepTheProfileEntry(identity: string, entry: ProfileExecution | null, must: boolean): void
  launches(): Pick<LaunchRegistry, 'closed'>
  modelCatalogues(): ModelCatalogues
  now(): number
  originOf(by: Caller): TurnOrigin | null
  pairsReadForTheHead(): Map<
    string,
    { piece: string; life: HostedSession } & ({ pair: ModelAndEffort } | { failed: string })
  >
  profileExecution(): ProfileExecutionRead
  profileExecutionConflicts(): readonly string[]
  profileOf(): (conversation: string) => string | null
  publishOurs(session: HostedSession, event: QueuedMessageEvent | UnqueuedMessageEvent): void
  publishStateIfChanged(session: HostedSession): void
  queuedAtAService(piece: PieceRow): boolean
  recordTheGive(
    target: HostedSession | string,
    piece: ThePieceWrittenDown,
    messageId: string | null,
    pairAsked?: ModelAndEffort | null,
    opening?: {
      readonly conversation?: NewSessionRecord
      readonly queued: QueuedMessageEvent
      readonly mailboxEntry?: QueuedMessage
    },
  ): void
  servicesHeldBack(): Set<string>
  servicesReadingAPair(): Set<string>
  servicesStarting(): Set<string>
  servicesToAdvance(): Set<string>
  settleBeforeUse(owner: string): Promise<void>
  slots(): ReadonlyMap<string, SessionSlot>
  startTheServiceFor(conversation: string, messageId: string): void
  startsInFlight(): Map<string, Promise<string>>
  startupRepairs(): Set<string>
  switchedFor(conversation: string, choice: ModelAndEffort): WhatItRunsOn['how']
  takeQueued(session: HostedSession, queued: QueuedMessage): boolean
  tellWhoeverGaveTheWork(holder: string): void
  theIdsItStandsFor(sessionId: string): readonly string[]
  thePairSetOn(conversation: string, pair: ModelAndEffort | null): void
  theProviderOfConversation(conversation: string): Provider | null
<<<<<<< 22b090dd187313cabf0af2ca11f90b2d15a3ca12
  theSelectedModel: AgentKnowledgeAndSettings['theSelectedModel']
=======
  theSelectedModel(
    provider: Provider,
    profileSlug: string | null,
    named: { readonly model?: string; readonly effort?: string },
    connectionId?: string,
  ): Promise<SelectedModel>
>>>>>>> 05db785730d7440443a8fa75df7fe8aca15feff8
  theServiceOf(
    conversation: string,
    rootlessReading?: () => boolean | undefined,
  ): string | 'unknown' | null
  theWorldMoved(what: RuntimeChangeMessage['what']): void
}

export class ServiceConversations {
  constructor(private readonly host: ServiceConversationsHost) {}

  /**
   * The agent `profile` names, as a service: its identity and its one conversation (`null` before
   * its first give); `normal` for an agent that is not one; `unknown` where its kind can't be told
   * and the database holds a service's conversation for it. ⚑ An agent whose kind can't be told
   * with no such conversation is given work and started as today.
   */
  theServiceAgent(
    profile: string,
  ):
    | { readonly is: 'normal' | 'unknown'; readonly why?: string }
    | { readonly is: 'service'; readonly identity: string; readonly conversation: string | null } {
    const folded = foldProfileName(profile)
    const identity = this.host
      .deps()
      .store.agentIdentities()
      .find((one) => one.slug === folded)
    if (identity === undefined) return { is: 'normal' }
    const born = (): boolean =>
      this.host
        .deps()
        .store.servicesBorn()
        .some((one) => one.identity === identity.id)
    const read = this.host.profileExecution()
    if (!read.readable) return { is: born() ? 'unknown' : 'normal', why: read.why }
    const kind = kindOf(
      read,
      this.host.profileExecutionConflicts(),
      identity.id,
      identity.createdAt,
    )
    if (kind === 'unknown') return { is: born() ? 'unknown' : 'normal' }
    if (kind === 'normal') return { is: 'normal' }
    const entry = read.kept.profiles[identity.id]
    if (entry?.reserved !== undefined) return { is: 'unknown' }
    return {
      is: 'service',
      identity: identity.id,
      conversation: entry?.serviceConversation ?? null,
    }
  }

  /** Whether `profile` is, or may be, a service's agent: no ordinary start may run as it. */
  isAServicesAgent(profile: string): boolean {
    return this.theServiceAgent(profile).is !== 'normal'
  }

  /** A give to `profile`, as a service ({@link ServiceAtAGive}). */
  theServiceAtAGive(profile: string): ServiceAtAGive {
    const agent = this.theServiceAgent(profile)
    if (agent.is !== 'service') return agent
    if (this.host.deps().profileExecution?.owned !== true) {
      return { is: 'queue-not-owned' }
    }
    const { conversation } = agent
    return {
      is: 'service',
      conversation,
      provider:
        conversation === null
          ? (this.host.itsProvider(profile).provider ??
            this.host.deps().store.modelChoiceOf(profile)?.provider ??
            null)
          : this.host.theProviderOfConversation(conversation),
    }
  }

  /**
   * Record the service's one conversation and standing root without starting the provider.
   * Reserve the conversation, commit its birth, then bind it. Startup settles an interrupted write
   * (`reconcileProfileExecution`).
   */
  recordTheServiceConversation(
    profile: string,
    provider: Provider,
    asked: AgentModelChoice | null = null,
    withStandingRoot = true,
    connectionId?: string,
  ): string {
    const agent = this.theServiceAgent(profile)
    if (agent.is !== 'service' || agent.conversation !== null) {
      throw new Error(`${foldProfileName(profile)} is not a service without a conversation`)
    }
    const read = this.host.profileExecution()
    const entry = read.readable ? read.kept.profiles[agent.identity] : undefined
    if (entry === undefined) throw new Error(`${foldProfileName(profile)} is not a service`)
    const id = this.host.deps().newSessionId()
    const itsName = foldProfileName(profile)
    // Read before the reservation, so nothing between it and the row can leave it standing.
    const cwd = this.host.deps().resolveCwd(itsName, undefined)
    const title = withStandingRoot
      ? `${agentName(itsName, this.host.deps().store.agentIdentities())} (standing)`
      : undefined
    const selected = this.host.freshConnectionId(
      provider,
      itsName,
      connectionId ?? asked?.connectionId,
    )
    const pair =
      asked ??
      (additionalConnectionId(provider, selected) === undefined
        ? this.host.modelCatalogues().theSelectedPairIfNamed(provider, itsName)
        : null)
    const connection =
      selected === undefined
        ? this.host.deps().connectionFor?.(provider)
        : this.host.deps().connectionFor?.(provider, selected)
    this.host.keepTheProfileEntry(agent.identity, { ...entry, reserved: id }, true)
    try {
      this.host.deps().store.create({
        id,
        provider,
        cwd,
        approvalMode: this.host.deps().store.defaultApprovalMode(),
        profileId: itsName,
        ...(pair === null ? {} : { model: pair.model }),
        ...(pair?.effort == null ? {} : { reasoningEffort: pair.effort }),
        service: true,
        ...(title === undefined ? {} : { serviceStandingTitle: title }),
        ...(connection === undefined ? {} : { connectionId: connection.id }),
      })
    } catch (error) {
      this.host.keepTheProfileEntry(agent.identity, entry, false)
      throw error
    }
    this.host.keepTheProfileEntry(agent.identity, { ...entry, serviceConversation: id }, false)
    this.host.theWorldMoved('conversations')
    this.host.theWorldMoved('agents')
    return id
  }

  /**
   * A piece queued on `service`'s one conversation: the piece, its inputs and its `work_given`, in
   * one transaction. Its brief waits under `messageId` and nothing is handed over: it is queued.
   */
  acceptAtTheService(
    service: string,
    giving: ThePieceWrittenDown,
    messageId: string,
    pairAsked: ModelAndEffort | null,
  ): void {
    const slot = this.host.slots().get(service)
    if (slot !== undefined && slot.session === null && !onItsWayOut(slot)) {
      throw new Error(`${service} is still starting, so ${giving.label} was not written`)
    }
    this.host.recordTheGive(slot?.session ?? service, giving, messageId, pairAsked)
  }

  /**
   * After a row in `conversation`'s ledger: if it is a service's, see once this stretch has run
   * whether it is free for its next piece ({@link advanceTheService}).
   */
  aServiceMayTakeItsNext(conversation: string): void {
    if (this.host.servicesToAdvance().has(conversation)) return
    this.host.servicesToAdvance().add(conversation)
    queueMicrotask(async () => {
      try {
        if (this.host.startupRepairs().has(conversation))
          await this.host.settleBeforeUse(conversation)
        this.host.servicesToAdvance().delete(conversation)
        this.advanceTheService(conversation)
      } catch (error) {
        this.host.servicesToAdvance().delete(conversation)
        console.warn(
          `runtime host could not hand ${conversation} its next piece: ${errorMessage(error)}`,
        )
      }
    })
  }

  /**
   * Hand a service its next piece, once it is free. ⛔ At most one of its pieces is ever handed over
   * and open: nothing goes while one is being worked on (open, and no longer `waiting`), while a
   * brief is held for it, or while the conversation runs anything. Its oldest queued piece then
   * goes, alone ({@link aServiceBrief}), on the pair its give asked for. A service that runs nothing
   * is started for it ({@link startTheServiceFor}). An archived service's queue waits until it is
   * out of the archive.
   */
  private advanceTheService(conversation: string): void {
    if (this.host.deps().profileExecution?.owned !== true) return
    if (this.host.launches().closed) return
    // ⛔ Only a service whose kind is known: where it can't be told, nothing moves its queue.
    const service = this.host.theServiceOf(conversation)
    if (service === null || service === 'unknown') return
    if (this.host.keptStopped(conversation)) return
    if (
      this.host.servicesStarting().has(conversation) ||
      this.host.servicesHeldBack().has(conversation) ||
      this.host.servicesReadingAPair().has(conversation)
    ) {
      return
    }
    // ⚑ A read is taken by the first look after it: used now, or dropped and read again later.
    const read = this.host.pairsReadForTheHead().get(conversation)
    this.host.pairsReadForTheHead().delete(conversation)
    const queue = this.theQueueOf(conversation)
    if (queue === null || queue.blocking.length > 0) return
    const slot = this.host.slots().get(conversation)
    const session = slot?.session ?? null
    const held = this.host
      .deps()
      .store.messagesWaitingIn(conversation)
      .find((one) => one.piece !== undefined && one.rebrief !== true)
    if (held !== undefined) {
      // ⚑ A brief held while it ran nothing, and never handed over: its start delivers it.
      if (slot === undefined && !this.host.startsInFlight().has(conversation)) {
        this.host.startTheServiceFor(conversation, held.messageId)
      }
      return
    }
    // An earlier delivery wakes a stopped service before its next queued piece is handed over.
    if (slot === undefined && this.host.arrivals().has(conversation)) return
    const head = queue.waiting[0]
    if (head === undefined || head.messageId === null) return
    if (slot !== undefined && (session === null || !this.host.freeForItsNextPiece(session))) return
    // An omitted choice keeps the person's pair; an explicit Give replaces it.
    const personChose = this.host.deps().store.whatItRunsOn(conversation)?.aPersonChoseItAt != null
    let pair = head.asked ?? (personChose ? null : this.theServicesOwnPair(conversation))
    let unread: string | null = null
    if (pair === null && session !== null && !personChose) {
      // ⚑ Its agent names none: the pair it starts on is read first, and nothing is placed until
      // it is. A read is used only by the life and the piece it was read for.
      if (read === undefined || read.life !== session || read.piece !== head.piece) {
        this.readTheHeadsPair(session, head.piece)
        return
      }
      if ('failed' in read) unread = read.failed
      else pair = read.pair
    }
    const by: Caller = head.giver === null ? THE_APP_ITSELF : { ownerId: agentCallerId(head.giver) }
    const from = this.host.originOf(by)
    const brief: QueuedMessage = {
      id: head.messageId,
      kind: 'work',
      text: head.brief,
      since: this.host.now(),
      attachments: [],
      authorship: whoseWordsTheseAre(by, this.host.profileOf()),
      piece: head.piece,
      label: head.label,
      ...(from === null ? {} : { origin: from }),
    }
    const row: QueuedMessageEvent = {
      type: 'message_queued',
      messageId: brief.id,
      kind: 'work',
      text: brief.text,
      ...brief.authorship,
      piece: head.piece,
      label: head.label,
    }
    if (session !== null) {
      this.host.publishOurs(session, row)
      session.mailbox.push(brief)
      // ⛔ With no pair to run it on, it ends unsent: its piece stalls and its caller is told.
      if (unread !== null) {
        if (!this.endTheServicesBriefUnsent(conversation, brief.id, unread)) {
          this.host.servicesHeldBack().add(conversation)
        }
        return
      }
      if (pair !== null) this.host.switchedFor(conversation, pair)
      this.host.publishStateIfChanged(session)
      this.host.flushQueued(session)
    } else {
      if (!this.host.appendIntoItsLedger(conversation, { ...row, forItsNextStart: true })) {
        this.host.servicesHeldBack().add(conversation)
        return
      }
      this.host
        .heldAtAStop()
        .set(conversation, [...(this.host.heldAtAStop().get(conversation) ?? []), brief])
      if (pair !== null) this.host.switchedFor(conversation, pair)
      // ⚑ With none named, its start reads the pair its agent starts on: none a caller before asked.
      else if (!personChose) {
        this.host.thePairSetOn(conversation, null)
      }
      this.host.startTheServiceFor(conversation, brief.id)
    }
    this.host.theWorldMoved('work')
  }

  /** Read scoped defaults before placement; dispatch rechecks the life and piece after the read. */
  private readTheHeadsPair(life: HostedSession, piece: string): void {
    const conversation = life.id
    const agent = this.host.deps().store.identityOf(conversation)?.profileSlug ?? null
    const connectionId = this.host.deps().connectionFor
      ? this.host.deps().store.connectionOf(conversation)
      : null
    this.host.servicesReadingAPair().add(conversation)
    void this.host
      .theSelectedModel(life.provider, agent, {}, connectionId ?? undefined)
      .then(
        (own) => {
          this.host.pairsReadForTheHead().set(conversation, { piece, life, pair: own })
        },
        (error: unknown) => {
          console.warn(
            `runtime host could not read the pair ${conversation} starts on: ${errorMessage(error)}`,
          )
          this.host
            .pairsReadForTheHead()
            .set(conversation, { piece, life, failed: errorMessage(error) })
        },
      )
      .finally(() => {
        this.host.servicesReadingAPair().delete(conversation)
        this.aServiceMayTakeItsNext(conversation)
      })
  }

  /**
   * End a service's held brief unsent (`abandoned`): its piece stalls and its caller is told, and
   * nothing hands it over or starts the service for it again. ⛔ `false` when that ending could not
   * be written.
   */
  endTheServicesBriefUnsent(conversation: string, messageId: string, why: string): boolean {
    const session = this.host.slots().get(conversation)?.session ?? null
    if (session !== null) {
      const queued = session.mailbox.find((one) => one.id === messageId)
      if (queued === undefined) return true
      this.host.takeQueued(session, queued)
      this.host.publishOurs(session, {
        type: 'message_unqueued',
        messageId,
        reason: 'abandoned',
        detail: why,
        text: queued.text,
        ...queued.authorship,
      })
      this.host.publishStateIfChanged(session)
    } else {
      const still = this.host
        .deps()
        .store.messagesWaitingIn(conversation)
        .find((one) => one.messageId === messageId)
      if (still === undefined) return true
      const ended = this.host.appendIntoItsLedger(conversation, {
        type: 'message_unqueued',
        messageId,
        reason: 'abandoned',
        detail: why,
        text: still.text,
        ...still.authorship,
      })
      if (!ended) return false
      const left = (this.host.heldAtAStop().get(conversation) ?? []).filter(
        (one) => one.id !== messageId,
      )
      if (left.length > 0) this.host.heldAtAStop().set(conversation, left)
      else this.host.heldAtAStop().delete(conversation)
    }
    this.host.theWorldMoved('work')
    this.host.tellWhoeverGaveTheWork(conversation)
    return true
  }

  /** The pair a service's agent is set to run on, when it names one. */
  private theServicesOwnPair(conversation: string): ModelAndEffort | null {
    const agent = this.host.deps().store.identityOf(conversation)
    const provider = this.host.theProviderOfConversation(conversation)
    if (agent === null || provider === null) return null
    if (
      this.host.deps().connectionFor &&
      additionalConnectionId(provider, this.host.deps().store.connectionOf(conversation)) !==
        undefined
    )
      return null
    return this.host.modelCatalogues().theSelectedPairIfNamed(provider, agent.profileSlug)
  }

  /**
   * The start a give to `input`'s service would meet, while that service's conversation is
   * starting; `null` for any other give.
   */
  theServiceStartAGiveMeets(input: unknown): Promise<void> | null {
    const named =
      typeof input === 'object' && input !== null ? (input as { profile?: unknown }).profile : null
    if (typeof named !== 'string') return null
    const agent = this.theServiceAgent(named)
    if (agent.is !== 'service' || agent.conversation === null) return null
    const slot = this.host.slots().get(agent.conversation)
    return slot !== undefined && slot.session === null && !onItsWayOut(slot) ? slot.arrived : null
  }

  /**
   * A service's open pieces as its queue reads them: those that hold it (no longer waiting: handed
   * over, or ended unsent) and those waiting their turn, each in the order they were given. ⛔ `null`
   * where a row or a ledger it reads couldn't be read: an unread row may be the piece that holds it.
   */
  theQueueOf(
    conversation: string,
  ): { readonly blocking: readonly PieceRow[]; readonly waiting: readonly PieceRow[] } | null {
    const unread = rowsUnreadOnce()
    const open = this.host
      .deps()
      .store.piecesOwnedBy(conversation, unread)
      .filter((one) => TASK_IS_OPEN[one.state])
    if (unread.count > 0 || unread.ledgersSkipped > 0) return null
    return {
      blocking: open.filter((one) => one.state !== 'waiting'),
      waiting: open.filter((one) => one.state === 'waiting'),
    }
  }

  /**
   * A service's queue length for its card: the tasks still waiting their turn, or `null` when its
   * queue, or whether it is a service at all, can't be read.
   */
  itsQueue(conversation: string): { readonly queued?: number | null } {
    const service = this.host.theServiceOf(conversation)
    if (service === null) return {}
    if (service === 'unknown') return { queued: null }
    return { queued: this.theQueueOf(conversation)?.waiting.length ?? null }
  }

  /**
   * The one piece `service` is on: open, and no longer waiting its turn. ⛔ `null` with none, with
   * more than one, and where its queue can't be read.
   */
  thePieceItIsOn(service: string): PieceRow | null {
    const blocking = this.theQueueOf(service)?.blocking
    return blocking?.length === 1 ? (blocking[0] ?? null) : null
  }

  /**
   * The piece `service` is on, when `by` gave it or stands for the conversation that did: the reach
   * a caller has to a service, which ends with that piece. ⛔ Asked anew at every door, after any
   * wait, so it is never a reach to the next caller's piece.
   */
  thePieceItIsOnFor(service: string, by: Caller): PieceRow | null {
    const speaking = sessionSpeakingAs(by)
    if (speaking === null || speaking === service) return null
    const kind = this.host.theServiceOf(service)
    if (kind === null || kind === 'unknown') return null
    const piece = this.thePieceItIsOn(service)
    const giver = piece?.giver ?? null
    return giver !== null && this.host.theIdsItStandsFor(speaking).includes(giver) ? piece : null
  }

  /** Whether `by` gave the piece `row` (or stands for the one that did), and a service holds it. */
  itGaveItToAService(row: WorkRow, by: Caller): boolean {
    const speaking = sessionSpeakingAs(by)
    if (speaking === null || row.givenBy === null) return false
    const kind = this.host.theServiceOf(row.owner)
    return (
      kind !== null &&
      kind !== 'unknown' &&
      this.host.theIdsItStandsFor(speaking).includes(row.givenBy)
    )
  }

  /**
   * Whether `by` reaches `service` through the piece it is on.
   */
  itsCallerMessagesAService(service: string, by: Caller): boolean {
    return this.thePieceItIsOnFor(service, by) !== null
  }

  /** Whether the piece `row` waits, queued, at the service it was given: its brief reached nobody. */
  itWaitsQueuedThere(row: WorkRow): boolean {
    if (!this.host.itIsAService(row.owner)) return false
    return this.host
      .deps()
      .store.piecesOwnedBy(row.owner)
      .some((one) => one.piece === row.piece && this.host.queuedAtAService(one))
  }
}
