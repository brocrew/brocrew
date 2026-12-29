import type { GivingConversation } from '../spawn-rails'
import { effectiveApprovalOf } from '../session-disclosures'
import { type Caller, mayCommand, sessionSpeakingAs } from '../conversation-caller'
import {
  type DirectoryPageInput,
  type AgentsListed,
  type ArchivedListed,
  conversationDirectoryPage,
  type AgentCard,
} from '../agent-directory'
import {
  pieceItWasStartedFrom,
  aRowADeliveryCanStart,
  type WorkRow,
  type SessionStore,
} from '../../db/session-store'
import type { ReceivedInATurn } from '../../../shared/last-exchange'
import type { AgentStatusRead } from '../tool-families/host'
import type { PieceRow } from '../../../shared/task-contracts'
import { resolveConversationAddress } from '../../../shared/conversation-address'
import type { TheDoorsReach } from '../message-records'
import {
  type ProfileReading,
  PROFILES_PER_PAGE,
  type ProfileReport,
  type ConversationOnARecord,
  type WhatThePersonCanEnd,
  type WhoStartedIt,
} from '../agent-records'
import {
  type AgentIdentity,
  type ProviderUsageReading,
  type UsageWindowSeen,
} from '../../../shared/runtime-ipc'
import { agentsCalled } from '../../../shared/same-name'
import { backgroundWhat } from '../../../shared/agent-state'
import { kindOf, type ProfileExecutionRead } from '../../profile-execution-file'
import type { RowsUnread } from '../../../shared/rows-unread'
import type { CardReads } from './answer-reads'
import { nameTheConversation, whoseConversationIs } from './whose-words'
import type { ArchivedConversations } from '../../archived-file'
import type { SessionSlot } from './session-slot'
import type { ItsProvider } from '../../../shared/agent-roster'
import type { Provider } from '@brobot2/shared'
import type { Startable } from './deliveries'
import type { WorkThatNamesIt } from '../../../shared/piece-called'
import type { WorkOutOf } from '../work-records'

/** What AgentDirectoryReads reaches in RuntimeHost, each read only when called. */
interface AgentDirectoryReadsHost {
  archived(): ArchivedConversations
  calledUnder(
    conversation: string,
    piece: string | null,
    agent?: string,
  ): { readonly called: string; readonly address: string; readonly service?: true }
  cardFor(slot: SessionSlot, reads: CardReads, seeHeldPiece?: (piece: PieceRow) => void): AgentCard
  cardReads(): CardReads
  commandedNow(target: { readonly ownerId: string | null; readonly commandedBy: string | null }): {
    readonly ownerId: string | null
    readonly commandedBy: string | null
  }
  itGaveItToAService(row: WorkRow, by: Caller): boolean
  itsProvider(profileSlug: string): ItsProvider
  mayInterrupt(sessionId: string): boolean
  now(): number
  /** What each of these gave that is still open, from one read in the window worker if any. */
  openWorkOfEach(conversations: readonly string[]): Promise<WorkOutOf>
  profileExecution(): ProfileExecutionRead
  profileExecutionConflicts(): readonly string[]
  profileOf(conversation: string): string | null
  providerUsage(): Readonly<Record<Provider, readonly ProviderUsageReading[]>>
  readQuestionFailure(
    holder: string,
    asker: string,
  ): Pick<AgentStatusRead, 'questionFailure' | 'failureEvidence'>
  replacedBy(): Map<string, string>
  slots(): ReadonlyMap<string, SessionSlot>
  startable(sessionId: string): Startable | null
  stoppedCard(
    stopped: Startable,
    reads: CardReads,
    seeHeldPiece?: (piece: PieceRow) => void,
  ): AgentCard
  stoppedCardFor(sessionId: string, _by: Caller, _me: string | null): AgentCard | null
  theOneInItsPlace(sessionId: string): string
  theServiceAgent(
    profile: string,
  ):
    | { readonly is: 'normal' | 'unknown'; readonly why?: string }
    | { readonly is: 'service'; readonly identity: string; readonly conversation: string | null }
  theServiceOf(
    conversation: string,
    rootlessReading?: () => boolean | undefined,
  ): string | 'unknown' | null
  usageWindowsSeen(): Readonly<Record<Provider, readonly UsageWindowSeen[]>>
  whatToCallTheConversation(conversation: string): string
  workThatNames(conversation: string, unread?: RowsUnread): WorkThatNamesIt | null
}

type AgentDirectoryReadsDeps = { readonly store: SessionStore }

/** Who a conversation runs as and may reach: the agents, archived conversations and profiles it can see, an agent's card, and who started a conversation. */
export class AgentDirectoryReads {
  constructor(
    private readonly readDeps: () => AgentDirectoryReadsDeps,
    private readonly host: AgentDirectoryReadsHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): AgentDirectoryReadsDeps {
    return this.readDeps()
  }

  runningAs(sessionId: string): GivingConversation | null {
    const session = this.host.slots().get(sessionId)?.session
    if (session === null || session === undefined) return null
    return {
      sessionId,
      profileId: session.profileId,
      provider: session.provider,
      cwd: session.cwd,
      approvalMode: effectiveApprovalOf(session),
    }
  }

  async agentsVisibleTo(
    _by: Caller,
    _me: string | null,
    input: DirectoryPageInput = {},
  ): Promise<AgentsListed> {
    const { rows, ...continuation } = await this.conversationDirectoryPage(input, false)
    return { agents: rows.map((row) => row.card), ...continuation }
  }

  async archivedVisibleTo(
    _by: Caller,
    _me: string | null,
    input: DirectoryPageInput = {},
  ): Promise<ArchivedListed> {
    const { rows, ...continuation } = await this.conversationDirectoryPage(input, true)
    return {
      archived: rows.flatMap(({ card, archivedAt }) =>
        archivedAt === null ? [] : [{ card, archivedAt }],
      ),
      readAt: this.host.now(),
      ...continuation,
    }
  }

  whenItWasArchived(id: string): number | null {
    return this.host.archived().archivedAt(this.host.theOneInItsPlace(id))
  }

  /**
   * The page's conversations first, then what each gave that is still open in one read, then
   * their cards: a giver's open work folds every ledger it gave to, so it is not read per card.
   */
  private async conversationDirectoryPage(input: DirectoryPageInput, archived: boolean) {
    const { rows, ...continuation } = conversationDirectoryPage(input, archived, {
      store: this.deps.store,
      slots: this.host.slots().values(),
      now: this.host.now(),
      archivedAt: (id) => this.host.archived().archivedAt(id),
      visible: (row) =>
        this.host.slots().has(row.sessionId) ||
        (!this.host.replacedBy().has(row.sessionId) && aRowADeliveryCanStart(row)),
      card: (id) =>
        this.host.slots().has(id) || this.host.startable(id) !== null ? { agent: id } : null,
    })
    const given = await this.host.openWorkOfEach(rows.map((row) => row.card.agent))
    const reads = { ...this.host.cardReads(), given }
    return {
      rows: rows.flatMap(({ card: listed, archivedAt }) => {
        const card = this.cardFromReads(listed.agent, reads)
        return card === null ? [] : [{ card: { ...listed, ...card }, archivedAt }]
      }),
      ...continuation,
    }
  }

  /** What the person can take back or stop in it, as its own rows in the window offer it. */
  whatThePersonCanEnd(id: string): WhatThePersonCanEnd {
    const target = this.host.theOneInItsPlace(id)
    const session = this.host.slots().get(target)?.session
    return {
      inTheBackground:
        session?.handle.stopBackgroundWork === undefined
          ? []
          : session.background.running.map((row) => ({
              id: row.id,
              text: backgroundWhat(row).text,
            })),
      waiting: this.deps.store
        .messagesWaitingIn(target)
        .filter(({ authorship }) => authorship.attribution === undefined)
        .map(({ messageId, text }) => ({ id: messageId, text })),
    }
  }

  /** What opened the last ended turn, if its ledger has one. */
  whatOpenedItsLastTurn(id: string): {
    readonly took: ReceivedInATurn | null
    readonly readAt: number
  } {
    const target = this.host.theOneInItsPlace(id)
    return {
      took: this.deps.store.whatOpenedTheLastEndedTurn(target),
      readAt: this.host.now(),
    }
  }

  agentCard(id: string, by: Caller, me: string | null): AgentCard | null {
    const sessionId = this.host.theOneInItsPlace(id)
    const slot = this.host.slots().get(sessionId)
    if (slot === undefined) return this.host.stoppedCardFor(sessionId, by, me)
    return this.host.cardFor(slot, this.host.cardReads())
  }

  /** The same cards, sharing one given-work read without the status failure details. */
  async agentCards(ids: readonly string[]): Promise<ReadonlyMap<string, AgentCard | null>> {
    if (ids.length === 0) return new Map()
    const current = new Map(ids.map((id) => [id, this.host.theOneInItsPlace(id)]))
    const given = await this.host.openWorkOfEach([...new Set(current.values())])
    const reads = { ...this.host.cardReads(), given }
    return new Map(
      [...current].map(([id, sessionId]) => [id, this.cardFromReads(sessionId, reads)]),
    )
  }

  private cardFromReads(
    sessionId: string,
    reads: CardReads,
    seeHeldPiece?: (piece: PieceRow) => void,
  ): AgentCard | null {
    const slot = this.host.slots().get(sessionId)
    const stopped = slot === undefined ? this.host.startable(sessionId) : null
    return slot !== undefined
      ? this.host.cardFor(slot, reads, seeHeldPiece)
      : stopped === null
        ? null
        : this.host.stoppedCard(stopped, reads, seeHeldPiece)
  }

  /**
   * Its card. What it gave that is still open is read in the window worker, as list_agents reads
   * it: each giver's fold reads every ledger it gave to.
   */
  async agentStatus(id: string, _by: Caller, me: string): Promise<AgentStatusRead | null> {
    void _by
    const sessionId = this.host.theOneInItsPlace(id)
    const given = await this.host.openWorkOfEach([sessionId])
    const reads = { ...this.host.cardReads(), given }
    const failures: AgentStatusRead['failures'][number][] = []
    const seeHeldPiece = (piece: PieceRow): void => {
      const failure = piece.providerTurnFailure
      if (piece.giver === me && failure !== undefined)
        failures.push({ piece: piece.piece, failure })
    }
    const card = this.cardFromReads(sessionId, reads, seeHeldPiece)
    if (card === null) return null
    if (failures.length !== 0) return { card, failures, questionFailure: null }
    return { card, failures, ...this.host.readQuestionFailure(card.agent, me) }
  }

  /** Whether this caller's words may reach that conversation, at the send and command doors. */
  withinMessagingReach(sessionId: string, by: Caller, me: string | null = null): boolean {
    const target = this.host.slots().get(sessionId) ?? this.host.startable(sessionId)
    if (target === undefined || target === null) return false
    if (target.id === me) return true
    if (mayCommand(this.host.commandedNow(target), by)) return true
    const speaking = sessionSpeakingAs(by)
    if (speaking === null || speaking === sessionId) return false
    // A service's work comes through give_work, one piece at a time.
    return this.host.theServiceOf(sessionId) === null
  }

  messageDestination(address: string): string | null {
    const destination = resolveConversationAddress(address, this.deps.store)
    const current = this.host.theOneInItsPlace(destination)
    return this.host.slots().has(current) || this.deps.store.recordedOne(current) !== null
      ? destination
      : null
  }

  /** Ask also accepts a service profile, whose one shared conversation already exists. */
  questionDestination(address: string): string | null {
    const conversation = this.messageDestination(address)
    if (conversation !== null) return conversation
    const service = this.host.theServiceAgent(address)
    return service.is === 'service' ? service.conversation : null
  }

  /** A known piece label names its owner for reads; other doors retain their own reach. */
  theConversationAddressed(
    address: string,
    by: Caller,
    me: string | null,
    reach: TheDoorsReach,
  ): string {
    const owner = resolveConversationAddress(address, this.deps.store)
    if (owner === address) return address
    const row = this.deps.store.workByLabel(address)!
    // A stop still addresses the service piece itself, whether it is queued or active.
    if (reach === 'interrupting') {
      return this.host.itGaveItToAService(row, by) ||
        this.host.mayInterrupt(this.host.theOneInItsPlace(owner))
        ? owner
        : address
    }
    const admitted =
      reach === 'answering' ||
      this.withinMessagingReach(this.host.theOneInItsPlace(owner), by, me) ||
      (reach === 'messaging' && this.host.itGaveItToAService(row, by)) ||
      reach === 'reading'
    return admitted ? owner : address
  }

  profilesCalled(called: string): readonly string[] {
    return agentsCalled(called, this.deps.store.agentIdentities()).map(({ slug }) => slug)
  }

  profilesVisibleTo(after = ''): ProfileReading {
    const { identities, count } = this.deps.store.agentIdentityPage(after, PROFILES_PER_PAGE + 1)
    const page = identities.slice(0, PROFILES_PER_PAGE)
    const next = identities.length > PROFILES_PER_PAGE ? page.at(-1)?.slug : undefined
    return {
      profiles: page.map((one) => this.profileReport(one)),
      count,
      ...(next === undefined ? {} : { next }),
      usage: this.host.providerUsage(),
      windowsSeen: this.host.usageWindowsSeen(),
      readAt: this.host.now(),
    }
  }

  profileReport(
    one: Pick<AgentIdentity, 'id' | 'slug' | 'displayName' | 'createdAt'>,
  ): ProfileReport {
    const runsOn = this.host.itsProvider(one.slug).provider
    const kind = kindOf(
      this.host.profileExecution(),
      this.host.profileExecutionConflicts(),
      one.id,
      one.createdAt,
    )
    return {
      profile: one.slug,
      displayName: one.displayName,
      provider: runsOn,
      ...(kind === 'service' ? { isAService: true } : {}),
    }
  }

  whoStandsInItsPlace(
    conversation: string,
    unread: RowsUnread,
  ): ConversationOnARecord['inItsPlace'] {
    if (!this.host.replacedBy().has(conversation)) return null
    const standing = this.host.theOneInItsPlace(conversation)
    if (standing === conversation || this.host.replacedBy().has(standing)) return null
    return { conversation: standing, named: this.host.workThatNames(standing, unread) }
  }

  whoStartedIt(
    one: { readonly conversation: string; readonly parent: string | null },
    itself: readonly string[],
    agentOf: (conversation: string) => string,
    unread: RowsUnread,
  ): WhoStartedIt {
    const starter = one.parent
    if (starter === null) return { is: 'a-person' }
    if (itself.includes(starter)) return { is: 'you' }
    const from = pieceItWasStartedFrom(this.deps.store, one.conversation, starter, unread)
    return {
      is: 'an-agent',
      conversation: starter,
      called:
        from === null
          ? agentOf(starter)
          : this.host.calledUnder(starter, from, agentOf(starter)).called,
    }
  }

  theStarterCalled(
    starter: string,
    conversation: string | null,
    startedFrom: string | null,
    agent: string = this.host.whatToCallTheConversation(starter),
  ): string {
    const from =
      startedFrom ??
      (conversation === null
        ? (this.deps.store.rootOf(starter)?.piece ?? null)
        : pieceItWasStartedFrom(this.deps.store, conversation, starter))
    return from === null ? agent : this.host.calledUnder(starter, from, agent).called
  }

  theStarterOnACard(starter: string | null, conversation: string, reads: CardReads): string | null {
    if (starter === null) return null
    const agent = nameTheConversation(
      whoseConversationIs(this.host.profileOf(starter), reads.roster),
    )
    return this.theStarterCalled(starter, conversation, null, agent)
  }
}
