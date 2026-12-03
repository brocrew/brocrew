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
import { aRowADeliveryCanStart, type WorkRow, type SessionStore } from '../../db/session-store'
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
  type WhoStartedIt,
} from '../agent-records'
import type {
  AgentIdentity,
  ProviderUsageReading,
  UsageWindowSeen,
} from '../../../shared/runtime-ipc'
import { kindOf, type ProfileExecutionRead } from '../../profile-execution-file'
import { aChoiceIsInForce } from '../../../shared/model-choice'
import type { RowsUnread } from '../../../shared/rows-unread'
import type { CardReads } from './answer-reads'
import { nameTheConversation, whoseConversationIs } from './whose-words'
import type { ArchivedConversations } from '../../archived-file'
import type { SessionSlot } from './session-slot'
import type { ItsProvider } from '../../../shared/agent-roster'
import type { Provider } from '@brobot2/shared'
import type { Startable } from './deliveries'
import type { WorkThatNamesIt } from '../../../shared/piece-called'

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
  stoppedCardFor(
    sessionId: string,
    _by: Caller,
    _me: string | null,
    seeHeldPiece?: (piece: PieceRow) => void,
  ): AgentCard | null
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

  /**
   * 🔴 **The conversation a caller speaks as, as this host holds it** — the facts a give or a create
   * spends, or `null` when this host has no session for it (none, or a reservation whose provider
   * has not arrived: nothing to spend).
   *
   * ⚑ **A conversation whose process is stopping still speaks as itself** (D-016c, ruling b): a stop
   * changes nothing about a conversation (`05`), `message_agent` and `ask_question` never refuse a
   * sender for it, and a tool call reaches this host inside a stop — the provider delivers until its
   * query is closed, after a bounded interrupt. ⚑ **Its approval mode is the EFFECTIVE one** (499,
   * HO-036) — see `effectiveApprovalOf`: `auto` only while it runs `auto` and is not on its way back
   * to `ask`.
   */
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

  agentsVisibleTo(_by: Caller, _me: string | null, input: DirectoryPageInput = {}): AgentsListed {
    const { rows, ...continuation } = this.conversationDirectoryPage(input, false)
    return { agents: rows.map((row) => row.card), ...continuation }
  }

  archivedVisibleTo(
    _by: Caller,
    _me: string | null,
    input: DirectoryPageInput = {},
  ): ArchivedListed {
    const { rows, ...continuation } = this.conversationDirectoryPage(input, true)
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

  private conversationDirectoryPage(input: DirectoryPageInput, archived: boolean) {
    const reads = this.host.cardReads()
    return conversationDirectoryPage(input, archived, {
      store: this.deps.store,
      slots: this.host.slots().values(),
      now: this.host.now(),
      archivedAt: (id) => this.host.archived().archivedAt(id),
      visible: (row) =>
        this.host.slots().has(row.sessionId) ||
        (!this.host.replacedBy().has(row.sessionId) && aRowADeliveryCanStart(row)),
      card: (id) => {
        const slot = this.host.slots().get(id)
        if (slot !== undefined) return this.host.cardFor(slot, reads)
        const stopped = this.host.startable(id)
        return stopped === null ? null : this.host.stoppedCard(stopped, reads)
      },
    })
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
    return this.readAgentCard(id, by, me)
  }

  agentStatus(id: string, by: Caller, me: string): AgentStatusRead | null {
    const failures: AgentStatusRead['failures'][number][] = []
    const card = this.readAgentCard(id, by, me, (piece) => {
      const failure = piece.providerTurnFailure
      if (piece.giver === me && failure !== undefined)
        failures.push({ piece: piece.piece, failure })
    })
    if (card === null) return null
    if (failures.length !== 0) return { card, failures, questionFailure: null }
    return { card, failures, ...this.host.readQuestionFailure(card.agent, me) }
  }

  private readAgentCard(
    id: string,
    by: Caller,
    me: string | null,
    seeHeldPiece?: (piece: PieceRow) => void,
  ): AgentCard | null {
    const sessionId = this.host.theOneInItsPlace(id)
    const slot = this.host.slots().get(sessionId)
    if (slot === undefined) return this.host.stoppedCardFor(sessionId, by, me, seeHeldPiece)
    return this.host.cardFor(slot, this.host.cardReads(), seeHeldPiece)
  }

  /** Whether this caller's words may reach that conversation, at the send and command doors. */
  withinMessagingReach(sessionId: string, by: Caller, me: string | null = null): boolean {
    // ⚑ **D-017 · R2 · …or one this app is not running**, whose two fields are the ones
    // {@link mayCommand} reads below — see {@link startable}. ⚑ It is answered as for a running
    // one: a message starts it ({@link ensureRunning}).
    const target = this.host.slots().get(sessionId) ?? this.host.startable(sessionId)
    if (target === undefined || target === null) return false
    if (target.id === me) return true
    // ⚑ **D-017 · R10** — a commander that could never be reopened commands through the one in its
    // place ({@link commandedNow}).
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

  /**
   * 🔴 **Which IDENTITIES this caller may be told about** (488, HO-020's `list_profiles`,
   * HO-031 §2.3) — the population {@link RuntimeHost.agentsVisibleTo} cannot reach.
   *
   * ## ⛔ Why it is not that method narrowed, and cannot be
   *
   * ⚠️ **`467`'s sentence, one population over:** *"a conversation with nothing waiting on anybody
   * produces no queue row at all"* — and an identity that has never run produces no CONVERSATION.
   * ⛔ So the safe direction does not exist: a roster derived from live slots under-reports exactly
   * the identities nobody has started, which is the set a supervisor asking *who can I hire* is
   * asking about.
   *
   * ## ⚑ Every identity this app holds, and no grant read (D-014)
   *
   * ⛔ **Any agent may start a conversation as any agent this app holds**, so the listing is the
   * whole roster and there is nothing to fold it by. ⚠️ What it adds over a name an agent already
   * knows: whether this app holds an identity by that name at all (any other is `unknown-profile`),
   * what each one runs on, and all of it AS IT STANDS — `460` measured that nothing tells a running
   * conversation anything, so a launch-time line is a snapshot and this is a reading.
   *
   * ⚑ The page and its count use the same identity table as Give. A profile with no conversation
   * still has a row here.
   */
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
    const chosen = this.deps.store.modelChoiceOf(one.slug)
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
      // ⚑ **D-042 · R6 — the default in force.**
      defaultModel:
        chosen !== null && aChoiceIsInForce(chosen, runsOn)
          ? { provider: chosen.provider, model: chosen.model, effort: chosen.effort }
          : null,
      ...(kind === 'service' ? { isAService: true } : {}),
    }
  }

  /**
   * ⚑ **F009 · the conversation standing in the place of one that could never be reopened** — the end
   * of its chain of replacements (D-017 · R10), with the work that names it — or `null`: it was never
   * replaced. ⚠️ A chain that loops — only a hand-edited ledger makes one — has no end, so it names
   * none ({@link theEndOf}'s rule).
   */
  whoStandsInItsPlace(
    conversation: string,
    unread: RowsUnread,
  ): ConversationOnARecord['inItsPlace'] {
    if (!this.host.replacedBy().has(conversation)) return null
    const standing = this.host.theOneInItsPlace(conversation)
    if (standing === conversation || this.host.replacedBy().has(standing)) return null
    return { conversation: standing, named: this.host.workThatNames(standing, unread) }
  }

  /**
   * ⚑ **F009 · who started a conversation of an agent's record** — a person, when no conversation
   * did; the reader itself as `you`; else that conversation, named by its own piece above the piece
   * this one was started with (`SessionStore.pieceItWasStartedWith`: what its first words gave) — the
   * piece it started it from — as a sentence about one piece names a conversation (F033), with no
   * mark, ⛔ and never by its work now: a starter that has moved on is not named by work begun after
   * it started this one. ⚑ **Started with no piece** — by a message, as a conversation standing in
   * another's place usually is (D-017 · R10), whatever it is given later — **its name alone**, ⚑ but
   * a root owner's root still: a root names its owner in every sentence and is as old as it is.
   */
  whoStartedIt(
    one: { readonly conversation: string; readonly parent: string | null },
    itself: readonly string[],
    agentOf: (conversation: string) => string,
    unread: RowsUnread,
  ): WhoStartedIt {
    const starter = one.parent
    if (starter === null) return { is: 'a-person' }
    if (itself.includes(starter)) return { is: 'you' }
    const from = this.thePieceItWasStartedFrom(one.conversation, starter, unread)
    return {
      is: 'an-agent',
      conversation: starter,
      called:
        from === null
          ? agentOf(starter)
          : this.host.calledUnder(starter, from, agentOf(starter)).called,
    }
  }

  /**
   * ⚑ **The piece a conversation's starter started it from** — {@link whoStartedIt}'s rule: the
   * starter's own piece above the piece the conversation was started with (what its first words
   * gave), else — started with no piece, by a message — a root owner's root, else none. ⛔ Never the
   * starter's work now.
   */
  private thePieceItWasStartedFrom(
    conversation: string,
    starter: string,
    unread?: RowsUnread,
  ): string | null {
    const startedWith = this.deps.store.pieceItWasStartedWith(conversation, unread)
    return (
      (startedWith === null ? null : this.deps.store.pieceOfItsChainHeldBy(startedWith, starter)) ??
      this.deps.store.rootOf(starter)?.piece ??
      null
    )
  }

  /**
   * 🔴 **W4.175 — who started this conversation, as its launch line says it** — by the rule an
   * agent's record names a starter by ({@link whoStartedIt}): its own piece it started this one
   * from, as one piece alone with no mark, ⛔ never by its work now. ⚑ On a first launch from a
   * give, that piece is the give's own ({@link SessionSlot.startedFrom}), since the give is written
   * down after the brief; on every other launch it is read off the conversation's first words. ⚑
   * Started with no piece — by a message — a root owner by its root, else its name alone.
   *
   * ⚠️ **A first launch can say less than every later one**, and only of a starter that owns no
   * root: a conversation a second give reaches while it is still starting, whose first words may be
   * that give's — named by the first give's piece. It reads right from the next launch on.
   */
  theStarterCalled(
    starter: string,
    conversation: string | null,
    startedFrom: string | null,
    /**
     * ⚑ **W4.209 · its agent's name, when the caller has read the roster already** — an agent's
     * card ({@link AgentCard.parentCalled}), of which `list_agents` names many.
     */
    agent: string = this.host.whatToCallTheConversation(starter),
  ): string {
    const from =
      startedFrom ??
      (conversation === null
        ? (this.deps.store.rootOf(starter)?.piece ?? null)
        : this.thePieceItWasStartedFrom(conversation, starter))
    return from === null ? agent : this.host.calledUnder(starter, from, agent).called
  }

  /**
   * ⚑ **W4.209 · {@link AgentCard.parentCalled}** — {@link theStarterCalled}, its agent named off the
   * roster the card already read ({@link CardReads}).
   */
  theStarterOnACard(starter: string | null, conversation: string, reads: CardReads): string | null {
    if (starter === null) return null
    const agent = nameTheConversation(
      whoseConversationIs(this.host.profileOf(starter), reads.roster),
    )
    return this.theStarterCalled(starter, conversation, null, agent)
  }
}
