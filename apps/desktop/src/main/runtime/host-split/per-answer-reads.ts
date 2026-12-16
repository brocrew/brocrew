import type {
  PieceRow,
  WhatAConversationIsWaitingOn,
  StateWork,
} from '../../../shared/task-contracts'
import type { RowsUnread } from '../../../shared/rows-unread'
import type { RaisedQuestion, WorkInHand } from '../../../shared/question-contracts'
import type { StateLedger, WorkOutOf, ItsLedger } from '../work-records'
import type { OwedBy, OwedQuestion } from './deliveries'
import { questionKey } from '../question-rails'
import { REQUEST_IS_OPEN } from '../../../shared/questions'
import { openWorkOf } from '../../../shared/piece-called'
import {
  type AgentIdentity,
  agentName,
  type RuntimeChangeMessage,
} from '../../../shared/runtime-ipc'
import { pathTail } from '../../../shared/path-tail'
import { nameTheConversation, whoseConversationIs } from './whose-words'
import {
  canonicalAddressOf,
  describeConversationForRead,
} from '../../../shared/conversation-address'
import type {
  ConversationIdentity,
  ConversationIdentityBatchInput,
  ConversationTitleHistoryInput,
  ConversationTitleHistory,
  ConversationRenameInput,
  ConversationTitleAuthor,
  ConversationRenameResult,
  ConversationTitledEvent,
  CurrentRulesSetEvent,
} from '../../../shared/conversation-title'
import { renameConversation } from '../rename-conversation'
import type { SessionSlot } from './session-slot'
import type { WindowRoutingReads } from '../../database/index'
import type { SessionStore } from '../../db/session-store'
import type { WorkReads } from '../work-reads'

type PerAnswerReadsDeps = { readonly store: SessionStore }

/** `read`, memoised for one answer: each call holds its own cache, so a new answer reads again. */
function oncePerAnswer<T>(read: (id: string) => T): (id: string) => T {
  const held = new Map<string, T>()
  return (id) => {
    const known = held.get(id)
    if (known !== undefined) return known
    const value = read(id)
    held.set(id, value)
    return value
  }
}

/** What PerAnswerReads reaches in RuntimeHost, each read only when called. */
interface PerAnswerReadsHost {
  itIsAService(conversation: string): boolean
  theIdsItStandsFor(sessionId: string): readonly string[]
  settledForAPersonsWrite(conversation: string): Promise<void>
  intoItsOwnLedger(
    conversation: string,
    row: ConversationTitledEvent | CurrentRulesSetEvent,
    failed: string,
  ): Promise<void>
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  askersWhoRoutedTo(parent: string): ReadonlySet<string>
  whatToCallTheConversation(conversation: string): string
  slots(): ReadonlyMap<string, SessionSlot>
  windowRoutingReads(): WindowRoutingReads
  workReads(): WorkReads
  waitAsLastRead(): ReadonlyMap<string, ItsLedger>
  profileOf(): (conversation: string) => string | null
}

/** Reads shared across one answer, and what a conversation is called. */
export class PerAnswerReads {
  constructor(
    private readonly readDeps: () => PerAnswerReadsDeps,
    private readonly host: PerAnswerReadsHost,
  ) {}

  private get deps(): PerAnswerReadsDeps {
    return this.readDeps()
  }

  private get slots(): ReadonlyMap<string, SessionSlot> {
    return this.host.slots()
  }

  private get windowRoutingReads(): WindowRoutingReads {
    return this.host.windowRoutingReads()
  }

  private get workReads(): WorkReads {
    return this.host.workReads()
  }

  private get waitAsLastRead(): ReadonlyMap<string, ItsLedger> {
    return this.host.waitAsLastRead()
  }

  private get profileOf(): (conversation: string) => string | null {
    return this.host.profileOf()
  }

  onePieceReadPerAnswer(): (id: string) => readonly PieceRow[] {
    return oncePerAnswer((id) => this.deps.store.piecesOwnedBy(id))
  }

  oneQuestionReadPerAnswer(
    unread?: RowsUnread,
  ): (id: string) => ReadonlyMap<string, RaisedQuestion> {
    return oncePerAnswer((id) => this.deps.store.questionsRaisedIn(id, unread))
  }

  /** Resolve ledger then work-out defaults at this door; share waits for one answer only. */
  oneWaitReadPerAnswer(
    unread?: RowsUnread,
    ledger: (id: string) => StateLedger = this.oneStateLedgerReadPerAnswer(unread),
    workOut: WorkOutOf<StateWork> = this.oneStateWorkOutReadPerAnswer(unread),
  ): (id: string) => WhatAConversationIsWaitingOn {
    return this.workReads.oneWaitReadPerAnswer(unread, ledger, workOut)
  }

  /** Share both ledger projections for this answer only. */
  oneLedgerReadPerAnswer(unread?: RowsUnread): (id: string) => ItsLedger {
    return this.workReads.oneLedgerReadPerAnswer(unread)
  }

  oneStateLedgerReadPerAnswer(unread?: RowsUnread): (id: string) => StateLedger {
    if (!this.windowRoutingReads.active) return this.oneLedgerReadPerAnswer(unread)
    return oncePerAnswer((id) => ({
      routings: this.deps.store.routedRequestsOf(id, unread),
      raised: this.windowRoutingReads.raised(id, unread)!,
    }))
  }

  oneOwedReadPerAnswer(
    ledgerOf: (id: string) => StateLedger,
    idsOf = (id: string) => this.host.theIdsItStandsFor(id),
    askersOf = (id: string) => this.host.askersWhoRoutedTo(id),
  ): OwedBy {
    return oncePerAnswer((id) => {
      const ids = idsOf(id)
      const askers = new Set(ids.flatMap((one) => [...askersOf(one)]))
      const latest = new Map<string, OwedQuestion>()
      for (const asker of askers) {
        const { routings, raised } = ledgerOf(asker)
        for (const one of routings) {
          if (one.parent === null || !ids.includes(one.parent)) continue
          if (raised.get(one.requestId)?.raisedBy !== 'this-app') continue
          const asked = questionKey(one.askedBy, one.requestId)
          latest.delete(asked)
          latest.set(asked, { ...one, piece: raised.get(one.requestId)?.piece ?? null })
        }
      }
      return [...latest.values()]
        .filter(
          (one) =>
            REQUEST_IS_OPEN[one.state] &&
            one.escalatedAt === null &&
            (one.went.is === 'the-parent' || one.went.is === 'the-agent-the-asker-named'),
        )
        .sort((left, right) => left.at - right.at)
    })
  }

  ledgerAsKept<T extends StateLedger>(read: (id: string) => T): (id: string) => T | ItsLedger {
    if (this.windowRoutingReads.active) return read
    return (id) => (this.slots.has(id) ? this.waitAsLastRead.get(id) : undefined) ?? read(id)
  }

  /** Read this identity chain's open given work once for this answer. */
  oneWorkOutReadPerAnswer(unread?: RowsUnread): WorkOutOf {
    return this.workReads.oneWorkOutReadPerAnswer(unread)
  }

  oneStateWorkOutReadPerAnswer(unread?: RowsUnread): WorkOutOf<StateWork> {
    if (!this.windowRoutingReads.active) return this.oneWorkOutReadPerAnswer(unread)
    return oncePerAnswer((id) =>
      this.host
        .theIdsItStandsFor(id)
        .flatMap((one) => this.windowRoutingReads.given(one, unread) ?? [])
        .sort((left, right) => left.givenAt - right.givenAt),
    )
  }

  oneWorkReadPerAnswer(
    pieces?: (id: string) => readonly PieceRow[],
  ): (id: string) => readonly WorkInHand[] {
    const readPieces = pieces ?? this.onePieceReadPerAnswer()
    return oncePerAnswer((id) => {
      const projected = pieces === undefined ? this.windowRoutingReads.openWork(id) : undefined
      if (projected !== undefined) return projected
      const root = this.deps.store.rootOf(id)
      return [...(root === null ? [] : [{ label: root.label }]), ...openWorkOf(readPieces(id))]
    })
  }

  oneNamingPerAnswer(
    identities: () => readonly AgentIdentity[] = this.oneRosterPerAnswer(),
  ): (id: string) => string {
    return oncePerAnswer((id) => this.nameForAPerson(id, identities))
  }

  /**
   * Once per conversation per answer, for the stalled and stopped rows (card 91).
   * Per answer and never per host: a rename moves a name.
   */
  oneCallingPerAnswer(): (conversation: string) => string {
    return oncePerAnswer((conversation) => this.host.whatToCallTheConversation(conversation))
  }

  private oneRosterPerAnswer(): () => readonly AgentIdentity[] {
    let roster: readonly AgentIdentity[] | null = null
    return () => (roster ??= this.deps.store.agentIdentities())
  }

  /**
   * ⛔ **What a conversation is called in a sentence a person reads** (398) — 🔴 **its AGENT's name
   * since `734`** (`732` F-1, R41: *"every identity a person reads is NAMED (`agentName`), never by
   * slug, and never by a folder"*).
   *
   * ⚠️ **It was the basename of the working directory**, which `398` chose so a chain could tell two
   * conversations of one identity apart. ⛔ In the default folder every conversation is
   * `brobot-workspace`, so a person's queue read *"brobot-workspace waiting on brobot-workspace"*
   * and told nothing apart. ⚑ **Now {@link agentName} over the roster** — what
   * {@link whoseConversationIs} names with, so the queue and the band
   * ({@link whatToCallTheConversation}) cannot call one agent two things: the identity's display
   * name, or its folded slug where nobody named it.
   *
   * ⚑ **A conversation with NO identity keeps what it read before** — {@link folderOf} — and not
   * the band's category (*"an agent this app cannot name"*): a queue row about a conversation this
   * app holds no identity for still needs a word a person can find it by.
   *
   * ⚠️ **Two conversations of ONE identity now read the same name.** They can be live together —
   * `give_work` finds one conversation per giver and agent, so two givers' conversations of one identity are demand
   * (`428`), and a person opens or reopens one on no parent's rail — and then a
   * person's queue lists two rows that both say *"Bob waiting on you"*; the digest, too, names an
   * ended Bob beside its successor. ⚑ What tells them apart stays on the row BESIDE the name, never
   * instead of it (`732` F-6): a question's `request.askedBy` and `chain.links`, a decision's
   * `request.askedBy`; in the digest the task number, and on a claim line
   * its conversation (the line's id).
   */
  private nameForAPerson(sessionId: string, identities: () => readonly AgentIdentity[]): string {
    const profile = this.profileOf(sessionId)
    if (profile === null) return this.folderOf(sessionId)
    return agentName(profile, identities())
  }

  private folderOf(sessionId: string): string {
    const cwd = this.deps.store.recordedOne(sessionId)?.cwd ?? ''
    const base = pathTail(cwd)
    return base === '' ? sessionId : base
  }

  whatToCallTheConversation(conversation: string): string {
    return nameTheConversation(
      whoseConversationIs(this.profileOf(conversation), this.deps.store.agentIdentities()),
    )
  }

  nameByItsWork(conversation: string): string {
    return this.conversationForRead(conversation).line
  }

  addressOf(conversation: string): string {
    return canonicalAddressOf(this.deps.store, conversation)
  }

  conversationForRead(conversation: string) {
    return describeConversationForRead(
      this.deps.store,
      conversation,
      this.host.itIsAService(conversation),
      undefined,
      true,
    )
  }

  readConversationIdentity(conversation: string): ConversationIdentity | null {
    const { store } = this.deps
    if (store.conversationBinding(conversation) === null) return null
    const savedTitle = store.conversationTitle(conversation)
    const { address, title, profileFallback } = describeConversationForRead(
      store,
      conversation,
      this.host.itIsAService(conversation),
      savedTitle,
      true,
    )
    return {
      conversation,
      address,
      title,
      author: savedTitle?.author ?? null,
      ...(profileFallback ? { profileFallback } : {}),
    }
  }

  readConversationIdentities(
    input: ConversationIdentityBatchInput,
  ): readonly ConversationIdentity[] {
    return [...new Set(input.sessionIds)].flatMap((id) => {
      const identity = this.readConversationIdentity(id)
      return identity === null ? [] : [identity]
    })
  }

  readConversationTitleHistory(
    input: ConversationTitleHistoryInput,
  ): ConversationTitleHistory | null {
    const { store } = this.deps
    if (store.conversationBinding(input.sessionId) === null) return null
    return store.conversationTitleHistory(input.sessionId, input.before)
  }

  renameConversation(
    input: ConversationRenameInput,
    author: ConversationTitleAuthor,
  ): Promise<ConversationRenameResult> {
    return renameConversation(input, author, {
      store: this.deps.store,
      itIsAService: (id) => this.host.itIsAService(id),
      beforeWriting: (conversation) => this.host.settledForAPersonsWrite(conversation),
      record: async (conversation, titled) => {
        await this.host.intoItsOwnLedger(
          conversation,
          titled,
          'Could not record the conversation title.',
        )
        this.host.theWorldMoved('work')
        // Every list draws this title, so they are told as for a new or an ended conversation.
        this.host.theWorldMoved('conversations')
      },
    })
  }
}
