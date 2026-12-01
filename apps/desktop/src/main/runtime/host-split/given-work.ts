import type { Provider } from '@brobot2/shared'
import {
  type WhatItRunsOn,
  takeOnWorkRequestSchema,
  workRequestRefused,
  labelsSaid,
  type HeldPiece,
  workBriefText,
  doneConditionText,
} from '../spawn-rails'
import type { WhereItCameFrom } from '../../../shared/model-choice-contracts'
import {
  type Caller,
  sessionSpeakingAs,
  THE_APP_ITSELF,
  whoDidIt,
  aPersonTypedIt,
} from '../conversation-caller'
import type {
  TakeOnWorkOutcome,
  WaitOnAsked,
  UpdateWorkOutcome,
  TheCopiesRefusal,
} from './host-command-contracts'
import type { WorkRow } from '../../db/session-store'
import {
  theMessagesOf,
  TURN_ATTRIBUTION_KEYS,
  type QueueOutcome,
} from '../../../shared/runtime-ipc'
import { rowsUnreadOnce } from '../../db/rows-unread'
import { TASK_IS_OPEN } from '../../../shared/work-report-contracts'
import { keepSendOverflow, inputsWithOverflow, textWithOverflowResource } from '../send-overflow'
import { newWorkId } from '../../db/ids'
import { newQueuedMessageId } from '../queued-message'
import type { ThePieceWrittenDown, Told, NewBriefDelivery } from '../message-records'
import { AStartAfterItsWordsWereKept, type TheHeldMessagesCarrying } from './deliveries'
import { RecordWriteFailed } from '../record-write'
import {
  AStartThatDidNotHappen,
  ABriefThatDidNotArrive,
  SessionUnavailable,
} from '../session-unavailable'
import type { QueuedMessageEvent } from '../../../shared/conversation-events'
import { whoseWordsTheseAre } from './whose-words'
import {
  pieceLine,
  type WorkRetitled,
  type RetitleRail,
  RETITLE_SAID,
} from '../../../shared/piece-called'
import { aTaskChoiceSaid } from '../tool-families/delivery'
import type { WhatAPieceIsToIt } from '../work-records'
import type { WaitOn } from '../../../shared/task-contracts'
import type { RoutedRequest } from '../../../shared/question-contracts'
import { REQUEST_IS_OPEN, openQuestionsByWork } from '../../../shared/questions'
import { NOTHING_IN_THE_BACKGROUND, NOTHING_SCHEDULED } from '../../../shared/agent-state'
import type { ToolRefusal } from '../agent-tools'
import { onItsWayOut } from './session-slot'
import type { TheTurnOnAPiece } from './hosted-session'
import { REPLY_SUMMARY_LIMIT } from '../../../shared/reply-summary-limit'
import type { ResourceRole } from '../../../shared/documents'
import { givenByAConversation } from '../../../shared/tasks'
import { QUEUED_NEVER_TOLD } from './services-and-records'
import type { GivenWorkHost } from './given-work-host'

export class GivenWork {
  constructor(private readonly host: GivenWorkHost) {}

  /**
   * ⚑ **D-042 · what the give's answer says it runs on** — read after the brief was handed over, so a
   * start reports the pair its launch named, the provider's default by its name included. ⚑ Its
   * effort is marked as what its provider REPORTS only when the provider last reported that very
   * effort (R5) — else it is a request: a pair just switched or started has run no turn yet, and
   * Claude states its effort only as a turn ends.
   */
  whatItRunsOnNow(
    conversation: string,
    /** The provider the give judged for — the conversation's own, when its row says nothing. */
    judged: Provider,
    how: WhatItRunsOn['how'],
    from: WhereItCameFrom | null,
    named: WhatItRunsOn['named'],
  ): WhatItRunsOn {
    const { selected, reported } = this.host.whatACardSaysItRunsOn(conversation)
    return {
      provider: this.host.theProviderOfConversation(conversation) ?? judged,
      model: selected?.model ?? null,
      effort: selected?.effort ?? null,
      effortReported:
        selected?.effort != null && reported !== null && reported.effort === selected.effort,
      how,
      from,
      named,
    }
  }

  /** Take personal work under an owned anchor after its request was recorded. */
  async takeOnWork(input: unknown, by: Caller): Promise<TakeOnWorkOutcome> {
    const parsed = takeOnWorkRequestSchema.safeParse(input)
    const malformed = (problems: readonly string[]): TakeOnWorkOutcome => ({
      ok: false,
      rail: 'malformed-request',
      detail: { problems },
    })
    if (!parsed.success) {
      return {
        ok: false,
        rail: 'malformed-request',
        detail: workRequestRefused(
          parsed.error.issues,
          input,
          Object.keys(takeOnWorkRequestSchema.shape),
        ),
      }
    }
    const asked = parsed.data
    const speaking = sessionSpeakingAs(by)
    const session = speaking === null ? null : (this.host.slots().get(speaking)?.session ?? null)
    if (
      session === null ||
      session.personalWorkTurn === null ||
      (session.handle.status() !== 'working' && session.handle.status() !== 'waiting_permission')
    )
      return { ok: false, rail: 'no-work-of-your-own', detail: {} }
    let parent: WorkRow | null
    let giver: string | null
    try {
      const opening = this.host
        .deps()
        .store.recordedTurnOpening(session.id, session.personalWorkTurn)
      if (
        opening === null ||
        !theMessagesOf(opening).some((part) =>
          TURN_ATTRIBUTION_KEYS.every((key) => key === 'movedFrom' || part[key] === undefined),
        )
      )
        return { ok: false, rail: 'no-work-of-your-own', detail: {} }
      const unread = rowsUnreadOnce()
      const owned = this.host.deps().store.piecesOwnedBy(session.id, unread)
      if (unread.count > 0 || unread.ledgersSkipped > 0) throw new Error('unread work')
      const root = this.host.deps().store.rootOf(session.id)
      if (asked.piece !== undefined) {
        if (this.host.startupRepairs().size > 0) await this.settlePieceBeforeUse(asked.piece)
        parent = this.host.pieceNamed(asked.piece)
        if (parent === null || parent.owner !== session.id)
          return malformed(['That parent is not work you hold.'])
      } else if (this.host.itIsAService(session.id)) {
        const active = owned.filter(
          (piece) => TASK_IS_OPEN[piece.state] && !this.host.queuedAtAService(piece),
        )
        if (active.length > 1)
          return malformed(['Your current work is unclear. Name the parent in piece.'])
        parent = active.length === 1 ? this.host.deps().store.workById(active[0]!.piece) : root
      } else {
        // A request from a person hangs under the work its turn drives, else the one piece it was
        // given, else its own root.
        const personParts = theMessagesOf(opening).filter((part) =>
          TURN_ATTRIBUTION_KEYS.every((key) => key === 'movedFrom' || part[key] === undefined),
        )
        const driven = new Set(personParts.flatMap((part) => part.drives ?? part.piece ?? []))
        const explicit =
          driven.size === 1
            ? owned.find((piece) => driven.has(piece.piece) && piece.briefHandedOver === true)
            : undefined
        const open = owned.filter(
          (piece) => TASK_IS_OPEN[piece.state] && piece.briefHandedOver === true,
        )
        const given = open.filter((piece) => piece.giver !== null)
        if (explicit !== undefined) parent = this.host.deps().store.workById(explicit.piece)
        else if (given.length > 1)
          return malformed([
            `Say which of your pieces this is for (${labelsSaid(given.map((piece) => piece.label))}): name it in piece.`,
          ])
        else if (given.length === 1) parent = this.host.deps().store.workById(given[0]!.piece)
        else if (root !== null) parent = root
        else if (open.length > 1)
          return malformed(['Your current work is unclear. Name the parent in piece.'])
        else parent = open.length === 1 ? this.host.deps().store.workById(open[0]!.piece) : null
      }
      giver =
        parent !== null && parent.parent !== null
          ? parent.givenBy
          : this.host.itIsAService(session.id)
            ? null
            : this.host.theParentInItsPlace(session.id)
    } catch {
      return { ok: false, rail: 'work-record-unavailable', detail: {} }
    }
    const kept = this.host.keptFor(session.id, asked.inputs ?? [])
    if (!kept.ok) return { ok: false, resourceRefusal: kept.refusal }
    const brief = keepSendOverflow(this.host.deps().resourcesRoot?.(), 'brief', asked.brief)
    if (!brief.ok) return { ok: false, resourceRefusal: brief.refusal }
    const done = keepSendOverflow(
      this.host.deps().resourcesRoot?.(),
      'definition_of_done',
      asked.definition_of_done,
    )
    if (!done.ok) return { ok: false, resourceRefusal: done.refusal }
    const overflow = [brief.overflow, done.overflow].filter((one) => one !== null)
    const queued = this.host.itIsAService(session.id)
    const rootAt = parent === null ? this.host.now() : null
    const at = this.host.now()
    const inputs = inputsWithOverflow(kept.files, overflow)
    const briefText = textWithOverflowResource(brief.inline, brief.overflow?.file.resource)
    const taken = await this.host.workRecords().takeOnWork({
      owner: session.id,
      under: parent,
      piece: newWorkId(),
      title: asked.title,
      brief: briefText,
      definitionOfDone: done.inline,
      inputs,
      messageId: queued ? newQueuedMessageId() : null,
      ordinalAtLeast: session.ordinal,
      rootAt,
      at,
    })
    parent = taken.under
    const taking: Omit<ThePieceWrittenDown, 'inputBytes'> = {
      piece: taken.event.piece,
      parent: taken.under.piece,
      number: taken.number,
      label: taken.label,
      giver: null,
      title: asked.title,
      brief: briefText,
      definitionOfDone: done.inline,
      folder: null,
      givenFolder: null,
      inputs,
    }
    const entry = { sessionId: session.id, ordinal: taken.ordinal, at, event: taken.event }
    session.ordinal = Math.max(session.ordinal, entry.ordinal + 1)
    this.host.emitOurs(session, entry)
    this.host.theWorldMoved('work')
    let notice: 'sent' | 'held' | 'not-delivered' | null = null
    if (giver !== null) {
      try {
        const delivery = await this.host.queueMessage(
          this.host.theOneInItsPlace(giver),
          `The person gave ${this.host.whatToCallTheConversation(session.id)} new work: ${taking.title}.`,
          THE_APP_ITSELF,
          [],
          'notice',
          { appNotice: 'a-person-gave-new-work' },
        )
        notice = delivery.outcome === 'sent' ? 'sent' : 'held'
      } catch (error) {
        // ⚑ Card 103 · kept before a start that failed: the giver's next start reads it.
        notice = error instanceof AStartAfterItsWordsWereKept ? 'held' : 'not-delivered'
      }
    }
    if (queued) this.host.aServiceMayTakeItsNext(session.id)
    return {
      ok: true,
      piece: taking.piece,
      label: taking.label,
      title: taking.title,
      root: parent!.label,
      notice,
      queued,
      ...(overflow.length === 0 ? {} : { overflow }),
    }
  }

  /**
   * ⚑ **D-016 · a give's brief, delivered as any message is** — {@link queueMessage}'s two
   * branches: straight in when the conversation takes a delivery now, and a stop under the handover
   * waited out and the conversation started again, the brief handed again to `deliver` (D-017 · R1:
   * *still closing* is never the answer); otherwise {@link deliverWhenItRuns} — woken, replaced,
   * held or sent. ⚑ A delivery that fails says so by type ({@link ABriefThatDidNotArrive}), so
   * `give_work` never answers it as a launch.
   *
   * ⚠️ **Either branch is ENTERED before this method's first `await`**, so a give that finds a
   * conversation has handed its brief over, or taken its place in that conversation's line, inside
   * the give's synchronous stretch.
   */
  async theBriefTo(
    conversation: string,
    giving: ThePieceWrittenDown,
    by: Caller,
    onRecorded: (to: string) => void,
    deliver: (to: string, onAStop?: (to: string) => Promise<QueueOutcome>) => Promise<QueueOutcome>,
  ): Promise<QueueOutcome> {
    const recordAndStart = async (to: string): Promise<QueueOutcome> => {
      const live = this.host.slots().get(to)?.session ?? null
      if (live !== null && !this.host.itStoppedUnder(live)) return deliver(to)
      const queued = this.briefForTheNextStart(giving, by)
      this.host.recordTheGive(live ?? to, giving, queued.messageId, null, { queued })
      onRecorded(to)
      await this.host.ensureRunning(to, null)
      return (await this.aRecordedBriefWasDelivered(to, giving.piece))
        ? { outcome: 'sent' }
        : { outcome: 'queued', messageId: queued.messageId }
    }
    const inArrivalOrder = (address: string): Promise<QueueOutcome> =>
      this.host.afterWhatArrivedFirst(address, async () => {
        const to = this.host.theOneInItsPlace(address)
        if (this.host.startupRepairs().has(to)) await this.host.settleBeforeUse(to)
        return this.host.runsNow(to) ? deliver(to, recordAndStart) : recordAndStart(to)
      })
    try {
      return await (this.host.takesADeliveryNow(conversation)
        ? deliver(conversation, inArrivalOrder)
        : inArrivalOrder(conversation))
    } catch (error) {
      if (error instanceof RecordWriteFailed) throw error
      // The reservation may have disappeared before it recorded a conversation.
      const vanished =
        !(error instanceof AStartThatDidNotHappen) &&
        this.host.slots().get(conversation) === undefined &&
        this.host.deps().store.recordedOne(conversation) === null
      throw new ABriefThatDidNotArrive(
        conversation,
        vanished
          ? new AStartThatDidNotHappen(
              new SessionUnavailable('not-recorded', `no resumable session: ${conversation}`),
            )
          : error,
      )
    }
  }

  briefForTheNextStart(
    piece: ThePieceWrittenDown,
    by: Caller,
  ): QueuedMessageEvent & { readonly messageId: string } {
    return {
      type: 'message_queued',
      kind: 'work',
      messageId: newQueuedMessageId(),
      text: piece.brief,
      piece: piece.piece,
      label: piece.label,
      forItsNextStart: true,
      ...whoseWordsTheseAre(by, this.host.profileOf),
    }
  }

  async aRecordedBriefWasDelivered(owner: string, piece: string): Promise<boolean> {
    await this.host.slots().get(owner)?.session?.flushing
    return this.host
      .deps()
      .store.piecesOwnedBy(owner)
      .some((one) => one.piece === piece && one.briefHandedOver === true)
  }

  workerTerminalAgreesWithRouting(birth: string, terminal: string): boolean {
    return [birth, terminal].every(
      (seen) => !this.host.replacedBy().has(seen) || this.host.theOneInItsPlace(seen) === terminal,
    )
  }

  /**
   * 🔴 **D-016 · the pieces one conversation HOLDS** — its root, when it owns one, then its open
   * pieces, in the order they were given, each saying whether it is the root. ⛔ **The conversation
   * itself and never its predecessors**: a piece never changes owner, and a replaced root owner has
   * its own new root (R11). ⚑ **D-022 · R4 — and whether each has reached it**: its root always
   * has; a piece has unless its give still waits to be sent to it ({@link itsGiveStillWaits}).
   */
  heldBy(conversation: string): readonly HeldPiece[] {
    const root = this.host.deps().store.rootOf(conversation)
    return [
      ...(root === null
        ? []
        : [{ piece: root.piece, label: root.label, giver: null, root: true, received: true }]),
      ...this.host
        .deps()
        .store.openPiecesOf(conversation)
        .map((one) => ({
          piece: one.piece,
          label: one.label,
          giver: one.giver,
          root: false,
          received: !this.host.itsGiveStillWaits(one),
        })),
    ]
  }

  heldTaskLines(held: readonly HeldPiece[], limit: number): readonly string[] {
    return held
      .slice(0, limit)
      .map((task) =>
        pieceLine(task.label, this.host.deps().store.workById(task.piece)?.title ?? null),
      )
  }

  private missingTaskChoice(held: readonly HeldPiece[]): string {
    return aTaskChoiceSaid(this.heldTaskLines(held, 5), held.length)
  }

  replyTaskChoice(caller: string): string | undefined {
    const held = this.heldBy(caller).filter((task) => task.received && !task.root)
    return held.length > 1 ? this.missingTaskChoice(held) : undefined
  }

  async settlePieceBeforeUse(spelled: string): Promise<void> {
    const row = this.host.pieceNamed(spelled)
    if (row !== null) await this.host.settleBeforeUse(row.owner)
  }

  /**
   * ⚑ **D-016 · the piece a caller spelled — by its label (`W1.2`) or its id (`work_…`)** — or `null`.
   * ⛔ It answers what exists; whether the caller may name it is each door's own question.
   */
  pieceNamed(spelled: string): WorkRow | null {
    return this.host.deps().store.workByLabel(spelled) ?? this.host.deps().store.workById(spelled)
  }

  /**
   * ⚑ **D-016 · what a piece a message names is to its sender and that agent** — see
   * {@link WhatAPieceIsToIt}. ⚠️ The agent id is read through the one in its place (R10), as every
   * door that takes one reads it.
   */
  whatAPieceIsTo(sender: string, agent: string, spelled: string): WhatAPieceIsToIt {
    const row = this.host.pieceNamed(spelled)
    if (row === null) return { is: 'none' }
    const there = this.host.theOneInItsPlace(row.owner) === this.host.theOneInItsPlace(agent)
    if (there && this.host.itWaitsQueuedThere(row)) {
      return { is: 'queued-there', piece: row.piece, label: row.label, title: row.title }
    }
    if (row.givenBy !== null && this.host.theIdsItStandsFor(sender).includes(row.givenBy)) {
      return { is: there ? 'given-to-it' : 'given-to-another', piece: row.piece, label: row.label }
    }
    if (this.heldBy(sender).some((one) => one.piece === row.piece)) {
      return { is: row.parent === null ? 'its-root' : 'held', piece: row.piece, label: row.label }
    }
    // 🔴 **F086 · …and one it holds that has ended** — the piece's row names its owner whatever
    // became of it, as the giver's own branch above reads it. ⛔ **The conversation itself, never one
    // it took the place of**, as {@link heldBy} reads what it holds: a piece never changes owner.
    if (row.owner === sender) {
      return { is: 'held-and-ended', piece: row.piece, label: row.label }
    }
    return { is: 'known', piece: row.piece, label: row.label }
  }

  /**
   * What a wait `asked` names, for the piece `row` that `caller` marks: an open piece other than
   * this one, an open question, a future time, or a scheduled job or background task in
   * the conversation holding the piece.
   */
  private whatAWaitIsOn(
    asked: WaitOnAsked,
    row: WorkRow,
    caller: string,
  ): { readonly ok: true; readonly on: WaitOn } | { readonly ok: false; readonly problem: string } {
    const no = (problem: string) => ({ ok: false as const, problem })
    // ⚑ A question its holder raised, or the caller: a giver may mark its piece waiting on a
    // question it asked for the holder.
    const itsRequest = (id: string): RoutedRequest | null => {
      for (const one of new Set([
        ...this.host.theIdsItStandsFor(caller),
        ...this.host.theIdsItStandsFor(row.owner),
      ])) {
        const found = this.host
          .deps()
          .store.routedRequestsOf(one)
          .find((each) => each.requestId === id)
        if (found !== undefined) return found
      }
      return null
    }
    if (asked.agent !== undefined) {
      const named = this.host.pieceNamed(asked.agent)
      if (named !== null) {
        if (named.piece === row.piece)
          return no('on.agent names this piece: a piece cannot wait on itself')
        const folded =
          named.parent === null
            ? null
            : this.host
                .deps()
                .store.piecesOwnedBy(named.owner)
                .find((one) => one.piece === named.piece)
        if (folded !== null && (folded === undefined || !TASK_IS_OPEN[folded.state])) {
          return no(
            `on.agent names ${named.label}, which has ended: say what the piece waits on now`,
          )
        }
        return { ok: true, on: { kind: 'agent', piece: named.piece, label: named.label } }
      }
      const request = itsRequest(asked.agent)
      if (request === null) {
        return no(
          `on.agent names no open piece and no question you asked: name a piece by its label, or ask with ask_question and name the question's id`,
        )
      }
      if (request.went.to === 'a-person') {
        return no(`on.agent names a question that waits on a person: name it as on.person`)
      }
      if (!REQUEST_IS_OPEN[request.state]) {
        return no(
          `on.agent names a question that is no longer open: say what the piece waits on now`,
        )
      }
      return { ok: true, on: { kind: 'agent', request: request.requestId } }
    }
    if (asked.person !== undefined) {
      const request = itsRequest(asked.person)
      if (request === null) {
        return no(
          'on.person names no question you asked: a question in your reply is not a request, so ask with ask_question(who_answers: a-person), or ask them to do something with request_action, first and name its id',
        )
      }
      if (request.went.to !== 'a-person') {
        return no(`on.person names a question that waits on an agent: name it as on.agent`)
      }
      if (!REQUEST_IS_OPEN[request.state]) {
        return no(
          `on.person names a question that is no longer open: say what the piece waits on now`,
        )
      }
      return { ok: true, on: { kind: 'person', request: request.requestId } }
    }
    if (asked.time !== undefined) {
      const at = Date.parse(asked.time)
      const now = this.host.now()
      if (!/^\d{4}-\d{2}-\d{2}T/.test(asked.time) || Number.isNaN(at)) {
        return no('on.time must be a date and time, such as 2026-10-15T09:00:00Z')
      }
      if (at <= now) return no('on.time is not ahead: name a time that is still to come')
      return { ok: true, on: { kind: 'time', at } }
    }
    const event = asked.event
    if (event === undefined) return no('on must name agent, person, time or event')
    const session = this.host.slots().get(row.owner)?.session ?? null
    const background = session?.background ?? NOTHING_IN_THE_BACKGROUND
    const scheduled =
      session?.scheduled ?? this.host.wakeUps().get(row.owner)?.level ?? NOTHING_SCHEDULED
    if (background.running.some((one) => one.id === event)) {
      return { ok: true, on: { kind: 'event', background: event } }
    }
    if (scheduled.jobs.some((one) => one.id === event)) {
      return { ok: true, on: { kind: 'event', job: event } }
    }
    return no(
      'on.event names no scheduled job or background task running in the conversation holding the piece: name one of its ids',
    )
  }

  /**
   * 🔴 **D-016 · name a piece, say where it stands, give it a new brief, close it, or keep files for
   * it** — `update_work` (plan ruling 7; R1, R2).
   *
   * A caller can edit a named task. An open child can also be closed, with a reason and evidence.
   * An ended piece accepts only a title edit.
   *
   * ⛔ **Every refusal is asked before anything is written**: a close asks take back's rails
   * ({@link whereItsHolderStands}), and the files are read and kept last of all — a kept file a
   * refusal left behind is harmless. ⚑ **Written into the OWNER's ledger**, whatever state that
   * conversation is in, in the order title, status line, files, new brief, close — so a status line
   * set with a close is written first, and a close writes `work_closed` BEFORE it takes back the
   * held messages that carry the piece: a held brief's `cancelled` ending, landing first, would fold
   * the piece `withdrawn`. 🔴 **D-047 · a new brief goes into the giver's own ledger too**, whole
   * ({@link noteWhatItGave}).
   *
   * ⚑ **Then the owner is told, once at most**: a new brief as a turn in the giver's words, naming
   * the piece's inputs — ⚑ **D-022 · R1 · a new brief riding a give that still waits queues
   * nothing**: the give goes out with it ({@link itsGiveStillWaits}); a close if its first brief
   * reached it, or files its giver added, as an app notice. The answer says what reached it
   * (D-022 · R3). A title, a status line and files the owner made are sent to nobody.
   * ⛔ **A root's lines are read by nothing that folds**
   * (R1): `rootLines` reads its newest two.
   *
   * ⚑ **D-022 · R4 — a piece is inferred only among those whose brief has reached the caller**: one
   * still held in its mailbox is one it cannot mean. ⛔ No turn-drive tiebreak, unlike `give_work`'s:
   * a status line landing on the wrong one of several known pieces is worse than a refusal that
   * names them.
   */
  async updateWork(
    input: {
      /**
       * A label or an id — `null`: the one piece the caller holds that has reached it, when exactly
       * one has (its root counts; D-022 · R4).
       */
      readonly piece: string | null
      readonly title: string | null
      readonly status: string | null
      /**
       * What the status line marks the piece as waiting on, as the caller named it ({@link
       * WaitOnAsked}) — `null`: no wait.
       */
      readonly on: WaitOnAsked | null
      /** A new brief, kept verbatim as said — `null`: none. */
      readonly brief: string | null
      readonly definitionOfDone?: string | null
      readonly close: boolean
      /** Files to keep, as spelled — relative to the caller's own folder. `[]`: none. */
      readonly resources: readonly string[]
    },
    by: Caller,
  ): Promise<UpdateWorkOutcome> {
    const invalid = (problems: readonly string[]): UpdateWorkOutcome => ({
      ok: false,
      rail: 'malformed-request',
      detail: { problems },
    })
    if (input.brief !== null) {
      const read = workBriefText.safeParse(input.brief)
      if (!read.success) return invalid(read.error.issues.map((issue) => issue.message))
    }
    if (input.definitionOfDone != null) {
      const read = doneConditionText.safeParse(input.definitionOfDone)
      if (!read.success) return invalid(read.error.issues.map((issue) => issue.message))
    }
    if (input.close && (input.brief !== null || input.definitionOfDone != null))
      return invalid([
        input.brief !== null
          ? 'close and brief contradict each other: a piece you close is given no new brief'
          : "close and definition_of_done can't go together: a closed piece takes no new done condition.",
      ])
    const caller = sessionSpeakingAs(by)
    const waiting =
      input.close && input.piece !== null && caller !== null
        ? this.host.untilTheCopiesCanBeEnded(this.host.theNamedChildPiece(input.piece))
        : null
    if (waiting !== null) await waiting
    const refused = (
      rail: Exclude<ToolRefusal, 'that-piece-has-ended' | TheCopiesRefusal>,
      detail: Readonly<Record<string, unknown>> = {},
    ): UpdateWorkOutcome => ({ ok: false, rail, detail })
    const notFound = refused('no-piece-by-that-name', {
      ...(input.piece === null ? {} : { piece: input.piece }),
    })
    if (caller === null) return notFound
    let row: WorkRow | null
    if (input.piece !== null) {
      if (this.host.startupRepairs().size > 0) await this.settlePieceBeforeUse(input.piece)
      row = this.host.pieceNamed(input.piece)
    } else {
      const held = this.heldBy(caller).filter((one) => one.received)
      if (held.length !== 1 || held[0] === undefined) {
        return refused('malformed-request', {
          problems: ['piece must name one task'],
          taskChoice: this.missingTaskChoice(held),
        })
      }
      row = this.host.deps().store.workById(held[0].piece)
    }
    if (row === null) return notFound
    const itsGiver =
      row.givenBy !== null && this.host.theIdsItStandsFor(caller).includes(row.givenBy)
    const itsOwner = row.owner === caller
    const root = row.parent === null
    const named = { piece: row.piece, label: row.label }
    const condition = input.definitionOfDone ?? null
    const revises = input.brief !== null || condition !== null
    const rebriefs = input.brief !== null
    const keeps = input.resources.length > 0
    const newStatus = input.status
    if (root && (rebriefs || input.close)) return refused('that-is-your-own-work', named)
    const aRootOrNothingButATitle =
      root || (newStatus === null && !revises && !input.close && !keeps)
    const folded = aRootOrNothingButATitle
      ? undefined
      : this.host
          .deps()
          .store.piecesOwnedBy(row.owner)
          .find((one) => one.piece === row.piece)
    if (folded !== undefined && !TASK_IS_OPEN[folded.state]) {
      return {
        ok: false,
        rail: 'that-piece-has-ended',
        detail: {
          ...this.host.howThePieceEnded(
            folded,
            caller,
            itsGiver || (itsOwner && row.givenBy === null),
          ),
          yoursToRetitle: true,
        },
        readAt: this.host.now(),
      }
    }
    // ⚑ **What a wait is on is checked before anything is written**, and after an ended piece and
    // whose act it is: a wait names something that will end it, and that something is still open.
    let waitsOn: WaitOn | null = null
    if (input.on !== null) {
      const read = this.whatAWaitIsOn(input.on, row, caller)
      if (!read.ok) return refused('malformed-request', { problems: [read.problem] })
      waitsOn = read.on
    }
    // ⛔ **A new brief and a close are about the piece's life**, and its opening row is unreadable.
    if (!root && (revises || input.close) && folded === undefined) return notFound
    // 🔴 **D-022 · R1 — a new brief of a piece whose give still waits rides that give**: its send
    // reads the newest brief, so nothing of its own is queued. ⚑ Asked here, before anything is
    // written, and this call's writes follow in the same tick — no handover can begin between the
    // question and the row.
    const withItsGive = rebriefs && folded !== undefined && this.host.itsGiveStillWaits(folded)
    // ⛔ A piece queued at a service is changed in its ledger alone: the service is neither started
    // nor told, and its brief, its files and its close go with it when its turn comes.
    const queued = folded !== undefined && this.host.queuedAtAService(folded)
    // ⛔ **…and its owner takes the row now**: a launch in flight takes it only once it lands
    // ({@link writeIntoItsLedger}), after its start may already have handed the give over with the
    // brief before — close's and take back's word for a launch in flight; the identical call acts
    // once it lands.
    const owning = this.host.slots().get(row.owner)
    if (withItsGive && owning !== undefined && owning.session === null) {
      return onItsWayOut(owning) ? notFound : refused('that-conversation-has-not-started', named)
    }
    // ⚑ **A close asks what a take-back asks, in its order**, before anything is written — and, at
    // a service, reads the turn working on the piece, asked to stop once it is closed.
    let held: TheHeldMessagesCarrying | null = null
    let itsTurn: TheTurnOnAPiece | null = null
    if (input.close && folded !== undefined && queued) {
      const stands = this.host.whereTheQueuedPieceStands(folded)
      if (!stands.ok) return refused(stands.because, named)
      held = stands.held
    } else if (input.close && folded !== undefined) {
      const stands = this.host.whereItsHolderStands(folded, by)
      if (!stands.ok) {
        return stands.because === 'out-of-its-reach' ? notFound : refused(stands.because, named)
      }
      held = stands.held
      itsTurn = this.host.theTurnOnThePieceItIsOn(folded, stands.held.session)
    }
    // ⚑ The copies passed up of its questions, which end with a close: read before anything is
    // written.
    const copies =
      input.close && held !== null
        ? this.host.theCopiesToEnd(row.owner, row.piece)
        : ({ ok: true, copies: [] } as const)
    if (!copies.ok)
      return { ok: false, rail: copies.because, detail: { ...named, ...copies.detail } }
    // ⚑ **R2 · the files, read, hashed and kept — the last thing that can refuse.**
    const kept = this.host.keptFor(caller, input.resources)
    if (!kept.ok) return { ok: false, resourceRefusal: kept.refusal }
    const brief =
      input.brief === null
        ? null
        : keepSendOverflow(this.host.deps().resourcesRoot?.(), 'brief', input.brief)
    if (brief !== null && !brief.ok) return { ok: false, resourceRefusal: brief.refusal }
    const done =
      input.definitionOfDone == null
        ? null
        : keepSendOverflow(
            this.host.deps().resourcesRoot?.(),
            'definition_of_done',
            input.definitionOfDone,
          )
    if (done !== null && !done.ok) return { ok: false, resourceRefusal: done.refusal }
    const overflow = brief?.overflow ?? null
    const doneOverflow = done?.overflow ?? null
    const closeReason =
      input.close && newStatus !== null
        ? keepSendOverflow(this.host.deps().resourcesRoot?.(), 'close_reason', newStatus)
        : null
    if (closeReason !== null && !closeReason.ok) {
      return { ok: false, resourceRefusal: closeReason.refusal }
    }
    const closeOverflow = closeReason?.overflow ?? null
    const statusLine =
      closeReason === null
        ? newStatus
        : closeReason.inline.slice(0, this.host.headOf(closeReason.inline, REPLY_SUMMARY_LIMIT))
    // A long done condition keeps its first part on the row and its whole text as the kept file.
    const newCondition = done === null ? null : done.inline

    if (input.title !== null) {
      this.host.writeIntoItsLedger(row.owner, {
        type: 'work_retitled',
        piece: row.piece,
        title: input.title,
        by: caller,
      })
    }
    if (statusLine !== null) {
      this.host.writeIntoItsLedger(row.owner, {
        type: 'work_status_set',
        piece: row.piece,
        line: statusLine,
        by: caller,
        ...(waitsOn === null ? {} : { waiting: true, on: waitsOn }),
      })
    }
    // ⚑ **R2 · their rows, in one transaction, with no ledger row of their own** (D-016 · R3): an
    // input when its giver hands it over, and what was made when its owner keeps it. ⚑ **D-026 ·
    // every window is told**, on `runtime:states`, once they are down.
    const role: ResourceRole = itsGiver && !input.close ? 'input' : 'made'
    const at = this.host.now()
    const written =
      kept.files.length === 0 &&
      overflow === null &&
      doneOverflow === null &&
      closeOverflow === null
        ? { rows: [], overflowRow: null, doneOverflowRow: null, closeOverflowRow: null }
        : await this.host.keptForAPiece(named.piece, role, kept.files, caller, at, [
            overflow === null ? null : { overflow, role: 'input' },
            doneOverflow === null ? null : { overflow: doneOverflow, role: 'input' },
            closeOverflow === null ? null : { overflow: closeOverflow, role: 'made' },
          ])
    const rows = written.rows
    // The holder reads the brief's start with a pointer; the whole text is the kept file.
    const newBrief =
      brief === null ? null : textWithOverflowResource(brief.inline, written.overflowRow?.resource)
    if (revises) {
      this.host.writeIntoItsLedger(row.owner, {
        type: 'work_rebriefed',
        piece: row.piece,
        ...(newBrief === null ? {} : { brief: newBrief }),
        ...(newCondition === null ? {} : { definitionOfDone: newCondition }),
        by: caller,
        // ⚑ **D-022 · R1 — the held give it rides**, said once, as the row is written.
        ...(withItsGive && folded?.messageId != null ? { messageId: folded.messageId } : {}),
        ...(newBrief !== null &&
        folded !== undefined &&
        givenByAConversation(folded) &&
        !withItsGive &&
        !queued
          ? { held: true as const }
          : {}),
      })
    }
    let closed: { readonly tookBackTheMessage: boolean; readonly endedQuestions: number } | null =
      null
    if (held !== null && folded !== undefined) {
      // 🔴 **591 · the owner's questions about it end with it**, counted before the row that ends
      // them — take back's count exactly.
      const endedQuestions =
        openQuestionsByWork(
          this.host.deps().store.routedRequestsOf(row.owner),
          this.host.deps().store.questionsRaisedIn(row.owner),
        ).get(row.piece)?.length ?? 0
      this.host.endThePiece(
        row.owner,
        { type: 'work_closed', piece: row.piece, by: caller },
        'work-closed',
        copies.copies,
      )
      // ⛔ **After `work_closed`, never before** — see this method's docblock.
      const tookBackTheMessage = this.host.takeBackTheHeldMessages(folded, held)
      // 🔴 **703 · what its giver still holds about it is false now.**
      if (givenByAConversation(folded)) this.host.takeBackWhatALaterFactMadeFalse(folded, 'closed')
      closed = { tookBackTheMessage, endedQuestions }
    }
    if (input.on !== null) this.host.reconcileWork(new Set([row.owner]))
    this.host.theWorldMoved('work')
    const live = this.host.slots().get(row.owner)?.session ?? null
    if (live !== null) this.host.publishStateIfChanged(live)

    // ⚑ **The piece as it now stands**, for the words that tell its owner.
    const title = input.title ?? folded?.title ?? row.title
    let told: Told<NewBriefDelivery> | null = null
    // ⚑ Only its giver gives a new brief, so `folded` was given by a conversation: the guard narrows.
    if (newBrief !== null && folded !== undefined && givenByAConversation(folded)) {
      const rebriefed = {
        ...folded,
        title: input.title ?? folded.title,
        ...(newCondition === null ? {} : { definitionOfDone: newCondition }),
      }
      // 🔴 **D-047 · its giver keeps the brief it gave, whole, in its own ledger** — before the
      // words go, so the row is down before this call answers.
      if (itsGiver)
        this.host.noteWhatItGave(caller, {
          piece: folded.piece,
          label: folded.label,
          as: 'rebriefed',
          to: folded.owner,
          title: rebriefed.title,
          brief: newBrief,
        })
      told = queued
        ? { delivery: 'with-its-give' }
        : await this.host.tellItsOwnerItsNewBrief(rebriefed, newBrief, by, withItsGive)
    } else if (closed !== null && folded !== undefined) {
      const endedPiece = { ...folded, title: input.title ?? folded.title }
      const reason =
        closeReason === null
          ? undefined
          : textWithOverflowResource(closeReason.inline, written.closeOverflowRow?.resource)
      told =
        queued || folded.briefHandedOver !== true
          ? { delivery: 'not-delivered', whyNotTold: QUEUED_NEVER_TOLD }
          : await this.host.tellItsOwnerItWasClosed(endedPiece, caller, whoDidIt(by), reason)
      void this.host.tellItsGiverThePieceEnded(
        endedPiece,
        'closed',
        sessionSpeakingAs(by),
        whoDidIt(by),
        reason,
      )
    } else if (role === 'input' && rows.length > 0) {
      told = queued
        ? { delivery: 'not-delivered', whyNotTold: QUEUED_NEVER_TOLD }
        : await this.host.tellItsOwnerOfItsInputs(
            { piece: row.piece, label: row.label, title, owner: row.owner },
            caller,
            rows,
          )
    }
    return {
      ok: true,
      piece: row.piece,
      label: row.label,
      owner: row.owner,
      title: input.title,
      status: statusLine,
      rebriefed: input.brief !== null,
      definitionOfDone: newCondition,
      kept: rows.map((one) => ({ resource: one.resource, name: one.name, role })),
      ...this.host.overflowsKept([
        [overflow, written.overflowRow],
        [doneOverflow, written.doneOverflowRow],
        [closeOverflow, written.closeOverflowRow],
      ]),
      closed,
      // ⚑ At a service, its close notice asks the turn working on it to stop, as a take-back's does.
      askedItsTurnToStop:
        closed !== null &&
        itsTurn !== null &&
        folded !== undefined &&
        this.host.itsNoticeAsksItsTurnToStop(folded, 'a-piece-closed', by, itsTurn),
      atAService: closed !== null && this.host.itIsAService(row.owner),
      ...(told ?? { delivery: null }),
    }
  }

  retitleForAPerson(spelled: string, title: string, by?: Caller): WorkRetitled {
    const refused = (rail: RetitleRail): WorkRetitled => ({
      ok: false,
      rail,
      reason: RETITLE_SAID[rail],
    })
    const trimmed = title.trim()
    if (trimmed === '') return refused('a-title-is-one-line')
    const row = this.host.pieceNamed(spelled)
    if (row === null) return refused('no-piece-by-that-name')
    this.host.writeIntoItsLedger(
      row.owner,
      {
        type: 'work_retitled',
        piece: row.piece,
        title: trimmed,
        by: by === undefined ? null : sessionSpeakingAs(by),
        ...(by !== undefined && sessionSpeakingAs(by) === null && !aPersonTypedIt(by)
          ? { actor: whoDidIt(by) }
          : {}),
      },
      () => this.host.theWorldMoved('work'),
    )
    return { ok: true, piece: row.piece, label: row.label, title: trimmed }
  }
}
