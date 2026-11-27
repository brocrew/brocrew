import type { PieceRow, WhatAConversationIsWaitingOn } from '../../../shared/task-contracts'
import type { RowsUnread } from '../../db/rows-unread'
import type { RaisedQuestion, WorkInHand } from '../../../shared/question-contracts'
import type { StateLedger, WorkOutOf, ItsLedger } from '../work-records'
import type { StateWork } from '../../db/window-work-reading'
import type { OwedBy, OwedQuestion } from './deliveries'
import { questionKey } from '../question-rails'
import { REQUEST_IS_OPEN } from '../../../shared/questions'
import { openWorkOf } from '../../../shared/tasks'
import {
  type AgentIdentity,
  agentName,
  type RuntimeChangeMessage,
} from '../../../shared/runtime-ipc'
import { pathTail } from '../../../shared/path-tail'
import { nameTheConversation, whoseConversationIs } from './whose-words'
import { canonicalAddressOf, describeConversationForRead } from '../conversation-address'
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
import type { WindowRoutingReads } from '../../db/window-routing-reads'
import type { WorkReads } from '../work-reads'
import type { SessionStore } from '../../db/session-store'

type PerAnswerReadsDeps = { readonly store: SessionStore }

/** What PerAnswerReads reaches in RuntimeHost, each read only when called. */
interface PerAnswerReadsHost {
  itIsAService(conversation: string): boolean
  theIdsItStandsFor(sessionId: string): readonly string[]
  settledForAPersonsWrite(conversation: string): Promise<void>
  intoItsOwnLedger(
    conversation: string,
    row: ConversationTitledEvent | CurrentRulesSetEvent,
    failed: string,
  ): void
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

  /**
   * ⚑ **One `piecesOwnedBy` per conversation, memoised across ONE answer** (474) —
   * {@link oneWorkReadPerAnswer}'s memo, moved down one level so that TWO folds can share a read.
   *
   * ⛔ **It exists because `474` asked a second question of the same rows.** *What open work is
   * this conversation holding* and *which of its work does this question name* are both answered
   * from a conversation's piece fold; a memo per fold would walk every blocked conversation's ledger
   * twice on a poll that runs every five seconds for the life of a window.
   *
   * ⚠️ **Per answer and never per host**, for {@link oneNamingPerAnswer}'s reason: a piece's state
   * moves while a window is open, and a cache that outlived the call would draw yesterday's board.
   */
  onePieceReadPerAnswer(): (id: string) => readonly PieceRow[] {
    const held = new Map<string, readonly PieceRow[]>()
    return (id: string): readonly PieceRow[] => {
      const mine = held.get(id)
      if (mine !== undefined) return mine
      const rows = this.deps.store.piecesOwnedBy(id)
      held.set(id, rows)
      return rows
    }
  }

  /**
   * ⚑ **One `questionsRaisedIn` per conversation, memoised across ONE answer** (474) —
   * {@link onePieceReadPerAnswer}'s shape, over the other ledger read a question row needs.
   *
   * ⛔ **It is the read `463` F4 found nobody was doing.** `437` wrote the task a question is about
   * into the asker's own ledger; {@link questionsForAPerson} never opened it, so the one exact edge
   * this app records was discarded between the write and the person.
   *
   * ⚠️ **Keyed by conversation and then by request id, which is the only sound order** — see
   * {@link questionsWaitingOn}, whose identical memo this replaces. A provider's request id is
   * session-local (Codex's is a JSON-RPC id, `number:1` for every connection's first server
   * request), so a single flat map from request id to question would merge two conversations'
   * first questions into one row.
   */
  oneQuestionReadPerAnswer(
    // ⚑ **676 — handed a set by the one counted caller** ({@link questionsListedFor}).
    unread?: RowsUnread,
  ): (id: string) => ReadonlyMap<string, RaisedQuestion> {
    const held = new Map<string, ReadonlyMap<string, RaisedQuestion>>()
    return (id: string): ReadonlyMap<string, RaisedQuestion> => {
      const mine = held.get(id)
      if (mine !== undefined) return mine
      const raised = this.deps.store.questionsRaisedIn(id, unread)
      held.set(id, raised)
      return raised
    }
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
    const held = new Map<string, StateLedger>()
    return (id) => {
      const known = held.get(id)
      if (known !== undefined) return known
      const ledger = {
        routings: this.deps.store.routedRequestsOf(id, unread),
        raised: this.windowRoutingReads.raised(id, unread)!,
      }
      held.set(id, ledger)
      return ledger
    }
  }

  /**
   * ⚑ **F036 · the questions a conversation owes an answer to** — routed to it, and to each one it
   * took the place of ({@link theIdsItStandsFor}), as each asker's OWN ledger folds them (`ledgerOf`,
   * the read its own state takes — so a listing or a flush folds each ledger once), found through
   * {@link askersWhoRoutedTo}: the latest routing of each ({@link questionKey}), still open
   * ({@link REQUEST_IS_OPEN}), not escalated, and put to it as the PARENT or BY NAME — one its asker
   * addressed to a person is the person's, and one a channel refused is a person's to decide,
   * whoever may still answer them. ⚑ **Only a question this app raised** is owed by an agent: a
   * provider's own request is the person's, at its card.
   * ⚑ Oldest first, memoised across ONE answer, on {@link oneWorkOutReadPerAnswer}'s rule.
   */
  oneOwedReadPerAnswer(ledgerOf: (id: string) => StateLedger): OwedBy {
    const held = new Map<string, readonly OwedQuestion[]>()
    return (id) => {
      const mine = held.get(id)
      if (mine !== undefined) return mine
      const ids = this.host.theIdsItStandsFor(id)
      const askers = new Set(ids.flatMap((one) => [...this.host.askersWhoRoutedTo(one)]))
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
      const read = [...latest.values()]
        .filter(
          (one) =>
            REQUEST_IS_OPEN[one.state] &&
            one.escalatedAt === null &&
            (one.went.is === 'the-parent' || one.went.is === 'the-agent-the-asker-named'),
        )
        .sort((left, right) => left.at - right.at)
      held.set(id, read)
      return read
    }
  }

  /**
   * ⚑ **F036 · a conversation's wait reads as {@link waitAsLastRead} keeps them while it runs** —
   * else as `read` reads them; ⛔ never written here: what a state was derived from is kept where
   * that state is derived.
   */
  ledgerAsKept(read: (id: string) => ItsLedger): (id: string) => ItsLedger {
    if (this.windowRoutingReads.active) return read
    return (id) => (this.slots.has(id) ? this.waitAsLastRead.get(id) : undefined) ?? read(id)
  }

  /** Read this identity chain's open given work once for this answer. */
  oneWorkOutReadPerAnswer(unread?: RowsUnread): WorkOutOf {
    return this.workReads.oneWorkOutReadPerAnswer(unread)
  }

  oneStateWorkOutReadPerAnswer(unread?: RowsUnread): WorkOutOf<StateWork> {
    if (!this.windowRoutingReads.active) return this.oneWorkOutReadPerAnswer(unread)
    const held = new Map<string, readonly StateWork[]>()
    return (id) => {
      const known = held.get(id)
      if (known !== undefined) return known
      const rows = this.host
        .theIdsItStandsFor(id)
        .flatMap((one) => this.windowRoutingReads.given(one, unread) ?? [])
        .sort((left, right) => left.givenAt - right.givenAt)
      held.set(id, rows)
      return rows
    }
  }

  /**
   * 🔴 **The open work one conversation is holding, read once per conversation per answer** (434,
   * HO-024 criterion 20).
   *
   * ⛔ **{@link TASK_IS_OPEN} decides what *open* means**, which is the same predicate
   * {@link openWorkOf} asks and the reason `stalled` is inside it: nothing is driving that work
   * and the work has not ended, which is precisely the state a person reading a queue wants to
   * see beside a frozen child.
   *
   * ⚠️ **Memoised for `oneNamingPerAnswer`'s measured reason and not by analogy.** `402`'s shape is
   * three permission cards on ONE worker, so an unmemoised read would walk that child's task fold
   * three times for one poll — and this poll already runs every five seconds for the life of a
   * window.
   *
   * ⛔ **It reports and rules nothing.** Which of this work a question is about is not recorded
   * anywhere, and this does not decide it: see {@link WorkInHand}, whose whole docblock is that
   * distinction.
   *
   * ⚑ **D-016 · its root first, when it owns one** — the work a person gave it is work it holds, and
   * its owner may ask about it — then its open pieces.
   */
  oneWorkReadPerAnswer(
    // ⚑ **474 · handed in when a caller has its own piece memo, and built here when it does not.**
    // ⛔ Both arms are reached — {@link questionsForAPerson} passes its own because it asks the same
    // rows a second question, and the two other callers take the default.
    pieces?: (id: string) => readonly PieceRow[],
  ): (id: string) => readonly WorkInHand[] {
    const held = new Map<string, readonly WorkInHand[]>()
    const readPieces = pieces ?? this.onePieceReadPerAnswer()
    return (id: string): readonly WorkInHand[] => {
      const mine = held.get(id)
      if (mine !== undefined) return mine
      const projected = pieces === undefined ? this.windowRoutingReads.openWork(id) : undefined
      if (projected !== undefined) {
        held.set(id, projected)
        return projected
      }
      const root = this.deps.store.rootOf(id)
      // 🔴 **467 · {@link openWorkOf}**, which the store asks too, so the predicate is spelled once
      // for both.
      const open = [
        ...(root === null ? [] : [{ label: root.label }]),
        ...openWorkOf(readPieces(id)),
      ]
      held.set(id, open)
      return open
    }
  }

  /**
   * ⚑ **Named once per conversation, memoised across ONE answer** — `openQuestionOf`'s reason, one
   * column over.
   *
   * ⛔ **Per answer and never per host.** A conversation's name is its agent's name since `734` —
   * which a person's rename moves — and its folder where it has no agent, which a move can change;
   * a cache that outlived the call would print yesterday's name in today's chain. ⚑ Within one
   * answer it is a fact that cannot move. 🔴 **734 · and the roster is read once per answer too**
   * ({@link oneRosterPerAnswer}), and only when a conversation with an agent is named — or handed
   * in, where the caller has read it already: `digest`'s `identities` rule.
   *
   * ⚠️ **What the memo saves is different on each of its two callers, and the note said one thing
   * about both** (the review caught it). {@link questionsForAPerson} calls `chainReading` AND
   * `chainSentence`, and the second is itself a join of the first — so an unmemoised namer walks
   * every hop TWICE per question and reads a row each time, and a PM appearing in four escalated
   * chains is read once here instead of eight times. ⛔ {@link decisionsForAPerson} calls
   * {@link readingSentence}, which takes a finished reading and names nothing, so `name` runs once
   * per row there and the saving is only across rows raised by the SAME conversation — which is
   * `402`'s own measured shape: three cards on one worker.
   */
  oneNamingPerAnswer(
    // ⚑ **734 · handed in when a caller has already read the roster** — {@link digest} names a
    // proposer with it too — and built here, lazily, when it has not.
    identities: () => readonly AgentIdentity[] = this.oneRosterPerAnswer(),
  ): (id: string) => string {
    const named = new Map<string, string>()
    return (id: string): string => {
      const held = named.get(id)
      if (held !== undefined) return held
      const word = this.nameForAPerson(id, identities)
      named.set(id, word)
      return word
    }
  }

  /**
   * ⚑ **{@link whatToCallTheConversation}, once per conversation per answer** — for the stalled,
   * stopped and waiting-on-who-wrote rows (card 91). ⛔ Per answer and never per host: a rename
   * moves a name.
   */
  oneCallingPerAnswer(): (conversation: string) => string {
    const called = new Map<string, string>()
    return (conversation: string): string => {
      const held = called.get(conversation)
      if (held !== undefined) return held
      const word = this.host.whatToCallTheConversation(conversation)
      called.set(conversation, word)
      return word
    }
  }

  /**
   * ⚑ **The roster, read at most once per answer, and only when an agent is named** (734) —
   * {@link oneNamingPerAnswer}'s default. ⛔ Per answer and never per host: a rename moves a name.
   */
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

  /**
   * ⚑ **The basename of a conversation's working directory, falling back to the id** (398) — what
   * {@link nameForAPerson} answered for every conversation until `734`, and answers now only for one
   * with no identity. ⚑ The fallback is the id and never a word like *"a conversation"*.
   */
  private folderOf(sessionId: string): string {
    // ⚑ **`recordedOne` and not `find`**: that one drops a conversation with no provider ref yet,
    // and a chain must be able to name a child whose provider has not answered — which is exactly
    // the child a person is most likely to be asked about.
    const cwd = this.deps.store.recordedOne(sessionId)?.cwd ?? ''
    const base = pathTail(cwd)
    return base === '' ? sessionId : base
  }

  /**
   * 🔴 **What the AGENT in a conversation is called, for a sentence this app composes** (624,
   * `HO-095` §5.3) — {@link whoseConversationIs}, asked by a writer instead of by a card.
   *
   * ## ⛔ Why it is not {@link nameForAPerson}, which is the neighbouring method
   *
   * Name the agent by its display identity, not the cwd basename: several conversations can share one folder. Both surfaces name known agents alike; without an identity, this method says the category while the person's queue names the folder.
   *
   * ## ⚑ The app's ONE naming function, reached the way every other surface reaches it
   *
   * ⛔ **{@link agentName} through {@link whoseConversationIs}**, so this sentence and the AGENTS
   * rail and `list_agents` cannot come to call one identity three things. ⚠️ **The union's second
   * arm is not folded away here** — a conversation this app holds no identity for gets
   * {@link AN_AGENT_THIS_APP_CANNOT_NAME}, a category, and never the handle (`413` §4's surviving
   * clause).
   *
   * ## ⚠️ What it costs, stated
   *
   * ⛔ **Two reads per call** — `SessionStore.identityOf` and `SessionStore.agentIdentities` —
   * against {@link tellOneParent}'s existing one. ⚑ A notice is sent at most once per piece
   * ({@link HostedSession.toldAboutStall}) — so the price is per NOTICE and never per turn, which is
   * the same bound that method already states for its ledger read.
   *
   * 🔴 **724 · `720` F-C — it named whoever ASKED a turn to stop**, in those notices and in
   * `list_tasks`' line, which is what made it public: `agent-tools.ts` reaches it through
   * `AgentToolHost`. ⚑ **729 · a person's band names the holder and the giver with it** (`729` F-1,
   * R41, since `732`) — once per conversation per look. ⚠️ **Not for a durable row**:
   * `work_interrupted` carries the asker's identity SLUG since `732` ({@link recordTheAsk}), and a
   * reader names it — a name frozen onto a row would outlive a rename.
   *
   * ⚑ **D-016 · commit 7 · R3 — where no piece in the sentence already names the conversation, the
   * sentence says {@link nameByItsWork}**, which reads this beside the piece it owns: one agent can
   * hold many conversations, and its name alone could name two of them. ⚑ **So an asker is named
   * that way now** — in the notices, in `list_tasks`' line (⚑ unless it is the reader, `729`, R90)
   * and on a person's band — and this names what a piece in the sentence already names: its holder
   * and its giver, or an agent rather than one of its conversations. ⚠️ `list_tasks` asks
   * {@link nameByItsWork} once per distinct conversation per call (memoised there), so its price is
   * per CALL and bounded by the rows that call returns — never per turn either.
   *
   * ⚑ **D-025 · a reply refused for an ended piece names who ended it** ({@link replyToParent}) —
   * once per refusal, and only when that was somebody other than the caller.
   */
  whatToCallTheConversation(conversation: string): string {
    // ⚑ **The two READS are this method; the WORD is {@link nameTheConversation}** — a free
    // function, so the arm this app meets least often is reachable from a test that has no store
    // to make an identity absent in.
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
      record: (conversation, titled) => {
        this.host.intoItsOwnLedger(conversation, titled, 'Could not record the conversation title.')
        this.host.theWorldMoved('work')
      },
    })
  }
}
