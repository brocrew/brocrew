import type { WhoCalledWhom, LastReported } from '../../../shared/who-called-whom'
import { handBackTheMainProcess } from './answer-reads'
import { providerDefinitions } from '../../providers/index'
import { CONTEXT_LOOKBACK_ROWS } from './conversation-inspection'
import type { AgentCard } from '../agent-directory'
import type { LedgerWalk } from '../../../shared/question-contracts'
import {
  type WorkspaceReading,
  type WhatNeedsAPerson,
  countedTogether,
} from '../../../shared/workspace-reading'
import type { WhatARestartWouldStopIn } from '../../../shared/updates'
import type { WhatIsBeingDone, ConversationAtWork } from '../../../shared/what-is-being-done'
import type {
  WhatEachConversationIsWaitingOn,
  ConversationWaiting,
} from '../../../shared/task-contracts'
import { rowsUnreadOnce } from '../../../shared/rows-unread'
import {
  listsWaitingOnAPerson,
  readOrSkip,
  ledgersSkippedOf,
  type ForestedConversation,
} from '../../db/session-store'
import {
  // ⚑ **621 · the SAME precedence, projected onto the conversation instead of onto a row**
  // (`HO-095` §5.1). ⛔ Not a second derivation — `whichWait` is private to that module and both
  // projections go through it, which is `099`'s one-derivation-two-projections rule.
  theWaitAConversationIsIn,
  // ⚑ **603/609 · the ONE composition every surface that reports a task's state reads**
  // (HO-091 §1). ⛔ It takes ONE source of everything a conversation is waiting on — `HO-088` §5.1:
  // *one mechanism, three sources — NOT three mechanisms*.
  composeWhatEachPieceIsWaitingOn,
} from '../../../shared/task-wait-vocabulary'
// ⚑ **D-006 · F018 — where the work a conversation holds stands**, beside its wait.
import { whereTheWorkItHoldsStands } from '../../../shared/piece-called'
import type {
  ForestTask,
  ForestNode,
  NamedConversation,
  ForestScope,
  ForestReading,
  ForestNodesPage,
} from '../../../shared/the-whole-forest'
import type { ForestListingAsked } from '../../database/forest-listing'
import { WindowReadUnavailable } from '../../database/window-reads'
import {
  type ForestFirstRead,
  readTheForestFirst,
  listedInOrder,
} from '../../database/forest-first-read'
import type { HostedSession } from './hosted-session'
import type { WorkspaceReadsHost } from './workspace-reads-host'

export class WorkspaceReads {
  constructor(private readonly host: WorkspaceReadsHost) {}

  whoCalledWhom(sessionId: string): WhoCalledWhom {
    return this.host.workReads().whoCalledWhom(sessionId)
  }

  /**
   * 🔴 **W4.203 · what each named conversation last reported** ({@link WhoCalledWhom.lastReported}),
   * from its own row and its own ledger, so an ended or replaced conversation answers as a running
   * one does. ⚑ Model and effort are its row's: what its provider last reported, else what it was
   * last set to run. ⚑ F099 · a Claude conversation from before models were recorded has its
   * model on its row too, read from its own transcript once ({@link recordWhatTheOlderOnesRan}).
   * ⛔ A conversation this app holds no row for is left out.
   */
  lastReportedOf(conversations: Iterable<string>): Record<string, LastReported> {
    const reported: Record<string, LastReported> = {}
    for (const conversation of conversations) {
      const runsOn = this.host.deps().store.whatItRunsOn(conversation)
      if (runsOn === null) continue
      reported[conversation] = {
        ...(runsOn.reportedModel !== null
          ? { model: runsOn.reportedModel, modelFrom: 'its-provider' as const }
          : runsOn.model !== null
            ? { model: runsOn.model, modelFrom: 'its-setting' as const }
            : { model: null, modelFrom: null }),
        ...(runsOn.reportedEffort !== null
          ? { effort: runsOn.reportedEffort, effortFrom: 'its-provider' as const }
          : runsOn.reasoningEffort !== null
            ? { effort: runsOn.reasoningEffort, effortFrom: 'its-setting' as const }
            : { effort: null, effortFrom: null }),
        context: this.lastContextOf(conversation),
      }
    }
    return reported
  }

  /**
   * 🔴 **F099 · the model each older Claude conversation ran, put on its record from Claude's own**
   * — for a conversation with NO model on record, reported or selected: one this app ran before it
   * recorded models (2026-10-01), and not run since. ⚑ The model Claude Code wrote on the newest
   * reply of its own transcript ({@link newestReplyModel}): the provider's own file
   * (`nativeTranscriptPath`), and only when it is the provider's record in this profile's home
   * (`isTheProvidersRecord`). Written as what its provider reported (`reported_model`), which it is;
   * ⚠️ its effort stays as it was, because Claude's transcript records none. ⚠️ A transcript names a
   * model the way the API answered (`claude-opus-5-5`, never the CLI's `[1m]`), which is why a
   * conversation with a selected model is left to its own next report.
   *
   * ⚑ **Once, by the data**: a conversation it records leaves the set, so a later launch reads only
   * those whose transcript is gone or names no model in its last 4 MB. ⛔ Not Codex (all its
   * conversations reported theirs), not a conversation brought in from elsewhere (its record is the
   * person's own), not one that never started (it has no transcript), and not one running now (its
   * own report is fresher). ⚑ One conversation at a time, handing the main process back between
   * them; it stops when a quit begins, and open windows are told once, at the end. Answers how many
   * it recorded and how many have no record left to read.
   */
  async recordWhatTheOlderOnesRan(): Promise<{ recorded: number; noRecordLeft: number }> {
    let recorded = 0
    let noRecordLeft = 0
    await handBackTheMainProcess()
    for (const one of this.host.deps().store.recorded()) {
      if (this.host.launches().closed) break
      const readEarlierModel = providerDefinitions[one.provider].transcripts.readEarlierModel
      if (readEarlierModel === undefined || one.adoptedAt !== null) continue
      const runsOn = this.host.deps().store.whatItRunsOn(one.sessionId)
      if (runsOn === null || runsOn.reportedModel !== null || runsOn.model !== null) continue
      const row = this.host.deps().store.find(one.sessionId)
      if (row === null || this.host.slots().has(one.sessionId)) continue
      // A conversation on a server keeps its transcript there, so none of it is read on this Mac.
      const home = this.host.providerHomeFor(row)
      if (home === null) continue
      const model = ((): string | null => {
        try {
          const found = this.host.deps().nativeTranscriptPath(one.provider, home, row.ref)
          return found !== null ? readEarlierModel(home, found) : null
        } catch {
          return null
        }
      })()
      // ⚑ The command reads the row again as it writes, so a report that landed meanwhile stands.
      if (model === null) noRecordLeft += 1
      else if (await this.host.settingRows().keepAnEarlierReport(one.sessionId, model))
        recorded += 1
      await handBackTheMainProcess()
    }
    // ⚑ The lists' rows carry what a provider reported, so an open window reads them again.
    if (recorded > 0 && !this.host.launches().closed) this.host.theWorldMoved('conversations')
    return { recorded, noRecordLeft }
  }

  /**
   * ⚑ **W4.203 · a conversation's newest context reading, and when it was recorded** — a seek back
   * on the ledger's `(session_id, generation, ordinal)` index over a BOUNDED stretch
   * ({@link SessionStore.newestOfType} with a floor): ⛔ no index holds these rows alone, so a
   * ledger with none — a conversation brought in from elsewhere, or from before readings were
   * recorded — would otherwise be walked whole. ⚑ The first read looks at its last
   * {@link CONTEXT_LOOKBACK_ROWS} rows; a later one only at the rows written since
   * ({@link contextAsLastRead}), keeping what it found before when those hold none — while they are
   * within the bound; past it, or when the ledger shrank (it was replaced), it is a first read
   * again. A store without that read answers `null`.
   */
  private lastContextOf(conversation: string): LastReported['context'] {
    const through = this.host.deps().store.nextOrdinal(conversation)
    const kept = this.host.contextAsLastRead().get(conversation)
    if (kept !== undefined && kept.through === through) return kept.context
    const floor = Math.max(0, through - CONTEXT_LOOKBACK_ROWS)
    // ⚑ What was found before still stands only when every row written since is looked at now;
    // past the bound, it is a first read again.
    const since =
      kept !== undefined && kept.through < through && kept.through >= floor ? kept : null
    const row =
      this.host
        .deps()
        .store.newestOfType?.(
          conversation,
          'context_reading',
          Number.MAX_SAFE_INTEGER,
          since?.through ?? floor,
        ) ?? null
    const context =
      row?.event.type === 'context_reading'
        ? { reading: row.event.reading, at: row.at }
        : (since?.context ?? null)
    this.host.contextAsLastRead().set(conversation, { through, context })
    return context
  }

  contextSizeOf(conversation: string): AgentCard['context'] {
    try {
      const reading = this.lastContextOf(conversation)?.reading
      if (reading?.kind === 'proportional') {
        return {
          used: reading.used,
          window: reading.window,
          ...(reading.windowSource === undefined ? {} : { windowSource: reading.windowSource }),
          percentUsed: Math.round((100 * reading.used) / reading.window),
        }
      }
      return reading?.kind === 'tokens'
        ? { used: reading.used, window: null, percentUsed: null }
        : null
    } catch {
      return null
    }
  }

  /** `walk` without the rows of archived conversations, which a person's lists leave out. */
  shown<Row>(walk: LedgerWalk<Row>, conversationOf: (row: Row) => string): LedgerWalk<Row> {
    return {
      ...walk,
      rows: walk.rows.filter((row) => !this.host.archived().has(conversationOf(row))),
    }
  }

  /**
   * 🔴 **One count and one moment — how much needs a person** (567, `564`'s second slice) — see
   * {@link WorkspaceReading}, which carries the whole argument. ⚑ **D-017b · it counted what was
   * *open* too, and no longer does**: open was a status a stop writes, so after a restart the line
   * said *nothing open* above a full list of conversations — the open/closed split the window no
   * longer draws.
   *
   * ## ⛔ Why this is one method and not several reads a renderer composes
   *
   * ⚠️ **`564` measured the gap and warned about the obvious shortcut:** *"Product has separate
   * typed reads for questions, decisions, proposals and limits, but no one aggregate or common
   * snapshot timestamp… **a renderer sum would race the separate reads**."* ⛔ Separate IPC round
   * trips are separate clocks, and one number over them is `HO-050` §3's animal — a figure that is
   * not measuring what it claims.
   *
   * ⚑ **This is that aggregate, and it is {@link whoCalledWhom}'s construction exactly.**
   * `better-sqlite3` executes on the calling thread, every statement below is synchronous, and
   * there is no `await` anywhere between the first of them and the stamp — so nothing can be
   * written between two of these counts and land in one of them. ⛔ **{@link WorkspaceReading.readAt}
   * is taken LAST**, after every read has returned, which is what makes it a completion point.
   *
   * ## ⚠️ The store's reads and never the host's mappers
   *
   * ⛔ **`questionsAPersonMustAnswer` and `decisionsAwaitingAPerson`, not {@link questionsForAPerson}
   * and its sibling.** Those two map one row to one row — the counts are identical, which
   * `two-counts-and-one-moment.test.ts` §2 asserts — and each of them also names every
   * conversation, folds its open work, reads its placement and walks its escalation chain. ⚑ The
   * rail's badge needs the number and none of that, and this read runs beside a queue that is
   * already paying for it. ⚑ **D-017 · R19 — the third is `instructionAsksWaiting`**, which
   * {@link instructionAsksForAPerson} hands over unmapped, so there is no cheaper read of it to take.
   * ⚑ **F097 — the fourth is `piecesWaitingOnWhoWrote`**, the walk
   * {@link waitingOnWhoWroteForAPerson} names each row's holder over: the badge needs the number and
   * none of the names.
   *
   * ## 🔴 What it does NOT read, and each absence is argued
   *
   * ⛔ **No slot map and no {@link runningStateOf}.** What needs a person is a durable fact and not
   * a live one, so this answer is derivable from a ledger alone — the property
   * `SessionStore.stalledWorkNobodyWasToldAbout` keeps — and the count does not move because a
   * window attached.
   *
   * ⛔ **No wall and no stalled work.** Both are a person's to READ and neither is a person's to
   * ANSWER; see {@link WHAT_NEEDS_A_PERSON}, where the three grounds are written down.
   *
   * ## ⚑ The entitlement, written down rather than implied
   *
   * ⛔ **`no session`, its `…ForAPerson` neighbours' word for their reason.** It names no
   * conversation, so `203`'s owner check has nothing to be about. ⚠️ **Not `requireAPerson`** —
   * that gate's own sentence is *"changes what agents are allowed to do"*, and this changes
   * nothing, which is {@link whoCalledWhom}'s reading of the same question.
   *
   * ⛔ **And it is on the window wire and on NO toolset**, which is what keeps an agent off it: a
   * count of everything a person owns is not a fact this app hands to a
   * conversation. ⚠️ Its name deliberately does not end `ForAPerson`: that suffix CONSCRIPTS a verb
   * into `RuntimeScreen.lookForWhatIsYours`, and `564` ordered a read with no reader.
   */
  readWorkspace(): WorkspaceReading {
    // One reading per version of the person's queue; a short one is composed again.
    return this.host.forAPerson(
      'readWorkspace',
      () => this.readWorkspaceComposed(),
      (reading) => reading.needsYou.counted === 'in-full',
    )
  }

  private readWorkspaceComposed(): WorkspaceReading {
    // 🔴 **Keyed by {@link WHAT_NEEDS_A_PERSON}, so another population cannot be added to that
    // vocabulary without a read appearing here.** ⚑ `persons-queue.ts` merges the first two into
    // the one list a person reads and *Waiting on you* draws the other two beside it, and this
    // is that page counted rather than a second opinion about which populations are a person's.
    const waiting = listsWaitingOnAPerson(this.host.deps().store)
    const needsAPerson: Readonly<
      Record<WhatNeedsAPerson, LedgerWalk<unknown> | readonly unknown[]>
    > = {
      'a-question': this.shown(waiting.questions, (row) => row.askedBy),
      'a-decision': this.shown(waiting.decisions, (row) => row.askedBy),
      // ⚑ **D-017 · R19 — the asks against an identity's rules**, the read
      // {@link instructionAsksForAPerson} hands *Waiting on you*, so this count, the rail's badge
      // and that page are one number. ⚠️ A list and not a walk — see {@link countedTogether}.
      'an-instruction-ask': this.host.instructionAsksNow(),
      // The agents' requests to register an MCP server, the read *Waiting on you* draws.
      'a-server-request': this.host.mcpServerRequestsNow(),
      // Keep the legacy reply-list contract aligned with the page; answered turns add no asks.
      'a-reply': this.shown(waiting.waitingOnWhoWrote, (row) => row.owner),
    }
    return {
      needsYou: countedTogether(Object.values(needsAPerson)),
      // ⛔ **LAST.** See {@link WorkspaceReading.readAt}.
      readAt: Date.now(),
    }
  }

  /**
   * 🔴 **W4.109 · B1 — what a restart of this app would stop, now** — read before an update is
   * installed, so it waits until nothing would be: no turn running (or a conversation still
   * starting), no question or card open, no message held, nothing left running in the background.
   *
   * ⚑ The slot map, like {@link whatIsBeingDone}: a live fact, read with no `await`, so no
   * conversation can move between two rows. ⚑ A schedule is not listed: it survives a restart.
   * ⚑ Busy is what {@link stateOf} calls active — a start or a message arriving, before its slot
   * has a session — and a message on its way into a turn (`turnOpened`, `flushing`, `handingOver`)
   * while its provider still says idle.
   */
  whatARestartWouldStop(): readonly WhatARestartWouldStopIn[] {
    const stopped: WhatARestartWouldStopIn[] = []
    const conversations = new Set([
      ...this.host.slots().keys(),
      ...this.host.startsInFlight().keys(),
      ...this.host.arrivals().keys(),
    ])
    for (const conversation of conversations) {
      const slot = this.host.slots().get(conversation)
      const session = slot?.session ?? null
      const status = session?.handle.status() ?? null
      const row: WhatARestartWouldStopIn = {
        conversation,
        name: this.host.whatToCallTheConversation(conversation),
        turnRunning: this.aTurnIsRunningIn(conversation),
        waitingOnAPerson: status === 'waiting_permission',
        heldMessages: session?.mailbox.length ?? 0,
        inTheBackground: session?.background.running.length ?? 0,
      }
      if (
        row.turnRunning ||
        row.waitingOnAPerson ||
        row.heldMessages > 0 ||
        row.inTheBackground > 0
      ) {
        stopped.push(row)
      }
    }
    return stopped
  }

  /**
   * Whether a turn is running in the conversation: it is starting, a message is arriving, its
   * provider is working, or a message is on its way into a turn.
   */
  private aTurnIsRunningIn(conversation: string): boolean {
    const slot = this.host.slots().get(conversation)
    const session = slot?.session ?? null
    return (
      this.host.startsInFlight().has(conversation) ||
      this.host.arrivals().has(conversation) ||
      (slot !== undefined && session === null) ||
      session?.handle.status() === 'working' ||
      (session !== null &&
        (session.turnOpened || session.flushing !== null || session.handingOver.length > 0))
    )
  }

  /** A turn is running in the conversation and it is not waiting on a person to answer. */
  private workingOnATurnNow(conversation: string): boolean {
    const status = this.host.slots().get(conversation)?.session?.handle.status() ?? null
    return this.aTurnIsRunningIn(conversation) && status !== 'waiting_permission'
  }

  /**
   * The conversations this app is RUNNING, each with its session, for the two reads that walk them.
   *
   * ⛔ **The ONE decision, asked and never re-derived** — {@link runningStateOf}, so a row either read
   * admits can never be one the band beside it draws as *this app is not running it*.
   * ⚠️ **TYPESCRIPT'S NARROWING and not a second guard**, named as such because an unreachable line
   * that reads like a rule is a rule nobody is measuring: `runningStateOf` answers `not-running`
   * for a slot with no session, so the null check below can never be the reason a row is dropped.
   */
  private runningWithItsSession<Row>(
    row: (conversation: string, session: HostedSession) => Row[],
  ): Row[] {
    return [...this.host.slots().entries()].flatMap(([conversation, slot]): Row[] => {
      if (this.host.runningStateOf(conversation) === 'not-running') return []
      const session = slot.session
      if (session === null) return []
      return row(conversation, session)
    })
  }

  /**
   * 🔴 **What each conversation this app is RUNNING was last told it is doing** (575,
   * `HO-063` §3 · `HO-054` §5) — see {@link WhatIsBeingDone}, which carries the whole argument.
   *
   * ## ⛔ The population is the SLOT MAP, and that is what makes it complete
   *
   * ⚠️ **No store read of any kind.** {@link readWorkspace} one method up counts a LEDGER; this
   * touches none, because *what is it doing right now* is a live fact and a ledger holds durable
   * ones — `421`'s split. ⚑ A ledger-derived
   * answer would report whatever a conversation was doing when it died, for ever, which is exactly
   * the pill `activityLine` had to be taught to stop drawing.
   *
   * ⛔ **And it is the whole population rather than a set the caller named.** See
   * {@link WhatIsBeingDone.conversations}: a complete reading makes *this app is running nothing
   * for that identity* a sound inference, and a set-shaped read makes it a statement about the set.
   * ⚠️ It is also the one shape that serves BOTH kinds of surface — one that has conversation ids
   * and a Team page that has identity slugs, and only a complete reading can be asked either
   * question (`byConversation`, `byIdentity`).
   *
   * ## ⚑ {@link runningStateOf} decides membership, and it is ASKED rather than re-derived
   *
   * ⛔ **The pair is decided ONCE** (`504`'s *carried, never recomputed*). A row this method
   * admitted while `running` called it `not-running` would put a doing line on a conversation the
   * band beside it draws as *this app is not running it*, which is two surfaces disagreeing about
   * one question (`304`). ⚠️ **So a CLOSING slot is out**, and so is a reservation whose provider
   * has not arrived — the second of which `509` measured reaching no list at all, and it is not
   * fixed here: a conversation with no row and no stream has nothing to say about what it is doing.
   *
   * ## ⚠️ The entitlement, written down rather than implied
   *
   * ⛔ **`no session`, {@link readWorkspace}'s word for the same reason.** It names no conversation,
   * so `203`'s owner check has nothing to be about. ⚠️ **Not `requireAPerson`**: that gate exists
   * where an AGENT could widen what agents may do, and this changes nothing.
   *
   * This aggregate is sent on the window wire; read tools expose conversation records separately.
   */
  whatIsBeingDone(): WhatIsBeingDone {
    const conversations = this.runningWithItsSession(
      (conversation, session): ConversationAtWork[] => {
        return [
          {
            conversation,
            // ⚑ **The slug the session is RUNNING as**, resolved once at launch.
            // ⛔ **637 · this said *"so the two lists join"* and that is FALSE** — it is the
            // launcher's spelling and a roster's identity is the folded one. See
            // {@link ConversationAtWork.identity}, where the measurement and the repair's price
            // are written down; the join every reader may make is on the CONVERSATION.
            identity: session.profileId,
            ...session.beingDone.current,
            // ⚑ **F093** — its latest context reading, or `null` ({@link ConversationAtWork.context}).
            context: session.latestContext,
          },
        ]
      },
    )
    // ⛔ **LAST**, after every row has been read. {@link WorkspaceReading.readAt}'s rule and the
    // same argument: nothing above this line awaits, so no session can move between two of these
    // rows and land in one of them.
    //
    // ⚑ **`Date.now()` and not `this.now()`**, which is the difference from
    // {@link BeingDoneTracker}'s stamps one field over: those are WHEN A THING HAPPENED and belong
    // to the same clock the ledger row does, and this is when this answer was finished — the app's
    // wall clock, exactly as {@link readWorkspace} takes it.
    return { conversations, readAt: Date.now() }
  }

  /**
   * 🔴 **What each conversation this app is RUNNING is waiting on** (621, `HO-095` §5.1 ·
   * `EXT-014` §5) — see {@link WhatEachConversationIsWaitingOn}, which carries the argument.
   *
   * ## ⛔ The hole, and why a surface could not close it for itself
   *
   * ⚠️ **`HO-095` §5.1:** *"BroBot's header, avatar and rail row read* Idle *while Task #1 was
   * being worked on by Ada"* — ⚑ **and the right pane on the same screen already knew.** ⛔ Every
   * fact was folded: the conversation's work handed out was open throughout. 🔴 **The only PLACE
   * the app could say it was a row of the work it held**, and a conversation a person started holds
   * no given piece (its root is not a row, R1) — so {@link composeWhatEachPieceIsWaitingOn} had
   * nothing to write it onto.
   *
   * ⛔ **And no window could derive it.** A wait moves when a ledger somewhere ELSE is written —
   * a child's `work_replied`, a person's decision — and the giver's own stream carries none of
   * that. ⚑ `RuntimeScreen.readTheWork` is the existing proof: it is a POLL precisely because
   * *"the conversation that gave the work is told nothing at all when the work moves."*
   *
   * ## ⚠️ It is `whatIsBeingDone`'s population and NOT its reading
   *
   * ⛔ **The membership gate is the same and is ASKED rather than re-derived** —
   * {@link runningStateOf}, so a row this method admits can never be one the band beside it draws
   * as *this app is not running it* (`304`). ⚑ **What differs is the cost and it is stated**:
   * `whatIsBeingDone` reads no store at all, and this takes {@link oneWaitReadPerAnswer}'s four
   * narrow reads per conversation — which is why it is its own door and its own poll rather than
   * a field on a read whose docblock promises *"No store read of any kind."*
   *
   * ⚠️ **Memoised across ONE answer, per conversation**, so a conversation that appears once costs
   * one set of reads and the memo dies with the call — {@link oneWaitReadPerAnswer}'s own rule
   * (*"per answer and never per host"*), inherited rather than rewritten.
   *
   * ## ⛔ The entitlement, written down rather than implied
   *
   * ⚑ **`no session`, and `whatIsBeingDone`'s words for it**: it names no conversation, so `203`'s
   * owner check has nothing to be about. ⛔ **On the window wire and on NO toolset** — this says
   * what every OTHER conversation in the app is waiting on, and that is not a fact this app hands
   * to a conversation.
   */
  whatEachConversationIsWaitingOn(): WhatEachConversationIsWaitingOn {
    return this.host.atTheListing('whatEachConversationIsWaitingOn', () =>
      this.whatEachConversationIsWaitingOnComposed(),
    )
  }

  private whatEachConversationIsWaitingOnComposed(): WhatEachConversationIsWaitingOn {
    // ⚑ **ONE memo for the whole answer** — see {@link oneWaitReadPerAnswer}. ⛔ Built OUTSIDE the
    // walk, because a memo built per row is three reads per conversation however many times the
    // conversation appears.
    // 🔴 **676 · F1 — and ONE set of the rows those reads could not read**, under the memo, so a
    // torn row two conversations' reads meet is one row — {@link pieceBoard}'s shape.
    const unread = rowsUnreadOnce()
    // ⚑ **D-017 · R11 · R19 — one set of ledger reads for the wait and for who owes it the next
    // move** ({@link oneLedgerReadPerAnswer}), and the reads every card shares ({@link cardReads}).
    // ⚑ D-036 · and one of the work each gave out ({@link oneWorkOutReadPerAnswer}), for both too.
    const ledger = this.host.oneLedgerReadPerAnswer(unread)
    const workOut = this.host.oneWorkOutReadPerAnswer(unread)
    const waiting = this.host.oneWaitReadPerAnswer(unread, ledger, workOut)
    const reads = this.host.cardReads()
    const conversations = this.runningWithItsSession(
      (conversation, session): ConversationWaiting[] => {
        // 🔴 **D-017 · R8 — the outer net**: a conversation whose reads throw is still listed, and
        // reads waiting on nothing.
        const unreadable: ConversationWaiting = {
          conversation,
          identity: session.profileId,
          waiting: null,
          work: null,
          needsYou: false,
          waitingOnTheAnswerOf: null,
          waitingOnTheWorkOf: [],
        }
        return readOrSkip(conversation, unread.in(conversation), [unreadable], () => [
          {
            conversation,
            // ⚑ **D-017 · R11 · R19 — who owes it the next move, in the ONE reading `list_agents`
            // states from** ({@link whoOwesIt}): the window draws it, and derives none of its own.
            ...this.host.whatItIsOwed(
              conversation,
              reads,
              unread,
              ledger(conversation),
              workOut,
              waiting,
            ),
            identity: session.profileId,
            // 🔴 **The composition's own precedence, about the CONVERSATION** — see
            // {@link theWaitAConversationIsIn}. ⛔ Asked of the conversation itself and never of a
            // row it holds: the two questions are different reads over one source (`621` §4.4).
            // ⚠️ **D-036 · no window reads it off this row**: the verdicts above decide the wait, and
            // this can still name an open question the host does not count as owed —
            // `openQuestionsByWork` keeps every open question about a piece, where {@link whoOwesIt}
            // also asks who raised it and whether a provider is parked on it. Only a reading built
            // without the verdicts (a test's) falls back to it.
            waiting: theWaitAConversationIsIn(waiting(conversation)),
            // 🔴 **D-006 · F018 — and where the work it holds stands**, off the rows `list_tasks`
            // composes, through the same memo: one `piecesOwnedBy` per running conversation, and
            // none for one never given work (its narrow read matches no row).
            // 🔴 **F033 · and a conversation a person started never reads as finished**: what it took
            // on for them, answered, leaves it waiting for their next words (one probe, the root's
            // own index).
            work: whereTheWorkItHoldsStands(
              composeWhatEachPieceIsWaitingOn(
                this.host.deps().store.piecesOwnedBy(conversation, unread),
                waiting,
              ),
              this.host.deps().store.rootOf(conversation) !== null,
            ),
          },
        ])
      },
    )
    // ⛔ **LAST**, after every row has been read — {@link WorkspaceReading.readAt}'s rule, and the
    // same argument: nothing above this line awaits, so no conversation can move between two of
    // these rows and land in one of them. ⚑ The count is read after the walk for the same reason.
    return {
      conversations,
      readAt: Date.now(),
      rowsUnread: unread.count + reads.asksUnread,
      ...ledgersSkippedOf(unread.ledgersSkipped),
    }
  }

  /**
   * Adds what only this host's memory holds to each conversation node: whether this app runs it,
   * and where it stands in a replacement, each conversation named with whether `drawn` holds it.
   */
  private placedHere(
    rows: readonly (ForestedConversation | ForestTask)[],
    drawn: ReadonlySet<string>,
  ): ForestNode[] {
    // Who stands where comes from the replacements kept in memory, so it costs no read.
    const named = (conversation: string): NamedConversation =>
      drawn.has(conversation)
        ? { is: 'a-conversation', conversation }
        : { is: 'a-conversation-this-reading-did-not-draw', conversation }
    // Each stand-in with the ones it took the place of, built once per answer.
    const standsInFor = new Map<string, NamedConversation[]>()
    for (const old of this.host.replacedBy().keys()) {
      const now = this.theEndOf(old)
      if (now !== null) standsInFor.set(now, [...(standsInFor.get(now) ?? []), named(old)])
    }
    const inItsPlace = (conversation: string): NamedConversation | null => {
      const now = this.theEndOf(conversation)
      return now === null ? null : named(now)
    }
    return rows.map((row) =>
      row.node === 'a-task'
        ? row
        : {
            ...row,
            running: this.host.runningStateOf(row.conversation),
            standsInFor: standsInFor.get(row.conversation) ?? [],
            inItsPlace: inItsPlace(row.conversation),
          },
    )
  }

  /**
   * The end of a conversation's chain of replacements ({@link theOneInItsPlace}), or `null` for
   * none. A chain that loops, which only a hand-edited ledger makes, has no end.
   */
  private theEndOf(conversation: string): string | null {
    const now = this.host.theOneInItsPlace(conversation)
    return now === conversation || this.host.replacedBy().has(now) ? null : now
  }

  /**
   * One forest reading: the workspace in one window, or the whole top-level tree holding a
   * conversation. See {@link ForestReading}. Read in the window-read worker where there is one.
   */
  async forestReading(scope: ForestScope): Promise<ForestReading> {
    const hidden = [...this.host.archived().ids()]
    const present = new Set([
      ...this.host.slots().keys(),
      ...this.host.startsInFlight().keys(),
      ...this.host.arrivals().keys(),
    ])
    const asked = {
      scope,
      measuredFrom: this.host.now(),
      running: [...present].filter((conversation) => this.workingOnATurnNow(conversation)),
      hidden,
      insteadOf: [...this.host.replacedBy().keys()].flatMap((replaced): [string, string][] => {
        const standIn = this.theEndOf(replaced)
        return standIn === null ? [] : [[replaced, standIn]]
      }),
    } satisfies ForestListingAsked
    const first = await this.host.forestRead(
      { kind: 'forest', asked },
      (result) => {
        if (result.kind !== 'forest') throw new WindowReadUnavailable()
        return result as ForestFirstRead
      },
      () => readTheForestFirst(this.host.deps().store, asked),
    )
    const listed = new Set(listedInOrder(first.listing))
    return {
      scope,
      measuredFrom: asked.measuredFrom,
      counts: first.listing.counts,
      root: first.listing.root,
      members: { total: first.listing.total, admitted: first.listing.admitted },
      context: first.listing.context,
      behind: first.listing.behind,
      nodes: { ...first.nodes, rows: this.placedHere(first.nodes.rows, listed) },
      unfolded: first.unfolded,
      heldByNoAgent: first.heldByNoAgent,
      readAt: Date.now(),
    }
  }

  /**
   * A later page of a {@link forestReading}'s nodes, its parents and givers named as drawn when
   * that reading lists them: `drawn` is every conversation it lists.
   */
  async forestNodes(
    drawn: readonly string[],
    conversations: readonly string[],
  ): Promise<ForestNodesPage> {
    const hidden = [...this.host.archived().ids()]
    const page = await this.host.forestRead(
      { kind: 'forest-nodes', conversations: [...conversations], drawn: [...drawn], hidden },
      (result) => {
        if (result.kind !== 'forest-nodes') throw new WindowReadUnavailable()
        return result
      },
      () => this.host.deps().store.forestNodesOf(conversations, new Set(drawn), hidden),
    )
    return {
      nodes: { ...page.nodes, rows: this.placedHere(page.nodes.rows, new Set(drawn)) },
      gone: page.gone,
      readAt: Date.now(),
    }
  }
}
