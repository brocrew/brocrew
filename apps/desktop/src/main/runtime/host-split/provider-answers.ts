import type {
  AnswerAck,
  ProviderAnswerAck,
  RuntimeChangeMessage,
} from '../../../shared/runtime-ipc'
import { answerRefusalOf, type PermissionDecision, type UserInputResponse } from '@brobot2/runtime'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { NO_LONGER_WAITING } from './server-requests'
import { type Caller, whoDidIt } from '../conversation-caller'
import type { HostedSession } from './hosted-session'
import type { TheWordsOfAQuestion } from './session-slot'
import type { UserDecisionEvent } from '../../../shared/conversation-events'
import type { SessionStore } from '../../db/session-store'

/** What ProviderAnswers reaches in RuntimeHost, each read only when called. */
interface ProviderAnswersHost {
  startupRepairs(): ReadonlySet<string>
  interruptWaitMs(): number
  aPersonAnswersAQuestionThisAppAsked(
    askedBy: string,
    requestId: string,
    asked: TheWordsOfAQuestion,
    response: UserInputResponse,
    by: Caller,
  ): Promise<AnswerAck>
  aPersonsAnswerComesTooLate(
    sessionId: string,
    requestId: string,
    by: Caller,
  ): ProviderAnswerAck | null
  isCurrentLife(session: HostedSession): boolean
  now(): number
  publishOurs(session: HostedSession, event: UserDecisionEvent): void
  publishStateIfChanged(session: HostedSession): void
  record(session: HostedSession, write: () => void, table?: string): void
  requireToAnswer(sessionId: string, by: Caller, requestId: string): HostedSession
  settleBeforeUse(owner: string): Promise<void>
  theWordsOf(askedBy: string, requestId: string): TheWordsOfAQuestion | undefined
  theWorldMoved(what: RuntimeChangeMessage['what']): void
}

type ProviderAnswersDeps = { readonly store: Pick<SessionStore, 'endPlanMode' | 'startPlanMode'> }

/** A person's answer to a provider's permission request or question, bounded and then recorded. */
export class ProviderAnswers {
  constructor(
    private readonly readDeps: () => ProviderAnswersDeps,
    private readonly host: ProviderAnswersHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): ProviderAnswersDeps {
    return this.readDeps()
  }

  /**
   * Say why an answer was refused, in a sentence, and keep the diagnostic (085).
   *
   * Translate {@link AnswerRefused} here, before `ipcMain.handle` serializes an error to `${name}: ${message}` and loses its typed reason. Keep raw ids and phases in diagnostics while returning wording the UI can explain.
   *
   * Anything that is not a refusal returns `null` and is rethrown by the caller, untouched.
   * Inventing a friendly sentence for an error nobody classified would be the worse failure: a real
   * fault, hidden behind reassurance.
   *
   * ⛔ **A refusal comes back as a VALUE, and 146 is why.** 142 added `not-usable` as a distinct
   * refusal so that a card the adapter had left open could be told from one that had gone — and
   * then translated all three into the same `Error`, which `ipcMain.handle` flattens to a message.
   * The renderer had no way to tell them apart, sent every one through `markRequestFailed`, and
   * killed a card the provider was still waiting on (145 HIGH 1). The distinction only exists if
   * something carries it: see {@link AnswerAck}.
   */
  private refusalOf(sessionId: string, requestId: string, error: unknown): AnswerAck | null {
    const refusal = answerRefusalOf(error)
    if (refusal === null) return null
    console.warn(
      `runtime session ${sessionId}: answering ${requestId} was refused (${refusal}): ${errorMessage(error)}`,
    )
    // ⚠️ **`not-usable` is the one whose card is STILL LIVE** (142; and, since `740`, `not-kept`,
    // below). `not-pending` and `not-offered` are about a
    // request that has gone, and their sentences are written in the past for that reason; this one
    // has to leave the user somewhere to go, because the question is still on screen and still
    // answerable. It is deliberately about the answer rather than about them: the only way to reach
    // it by ordinary clicking is a provider option whose label is entirely whitespace, which is our
    // problem and not theirs.
    //
    // 🔴 **740 · R99 (`736` F-6) — and a failed keep is said as a failed keep**, never as the
    // sentence about an empty answer: *always* is kept by this app before the answer goes (Codex's
    // approval of an MCP tool), and a keep that failed sent nothing. ⚑ **Still open**, as
    // `not-usable` is: every other button on the card still works. The cause — the file, and why —
    // is in the log line above, where it is the whole value of it.
    if (refusal === 'not-usable' || refusal === 'not-kept') {
      return {
        outcome: 'refused',
        reason:
          refusal === 'not-kept'
            ? '“always” could not be kept, so nothing was sent — this request is still waiting'
            : 'that answer cannot be sent: every question needs one that says something',
        stillOpen: true,
      }
    }
    return {
      outcome: 'refused',
      reason:
        refusal === 'not-pending'
          ? // ⚠️ **True on EVERY path to `not-pending`, which the first draft was not** (085 review).
            // It said "it ended with the turn that asked it", and there is at least one way here
            // where the turn is still running: Claude's `canUseTool` carries an `AbortSignal`, and
            // an abort force-rejects the broker mid-turn. A sentence that names a cause has to be
            // right about the cause; this one states only what is true in all of them — nobody is
            // waiting for it.
            NO_LONGER_WAITING
          : 'that is not one of the responses this request offers',
      stillOpen: false,
    }
  }

  async respondPermission(
    sessionId: string,
    requestId: string,
    decision: PermissionDecision,
    by: Caller,
  ): Promise<ProviderAnswerAck> {
    const over = this.host.aPersonsAnswerComesTooLate(sessionId, requestId, by)
    if (over !== null) return over
    const session = this.host.requireToAnswer(sessionId, by, requestId)
    // 🔴 **742 · `739` F-6 — bounded**, and what follows the answer is {@link aPermissionWasTaken}'s.
    return await this.answerTheProvider(
      session,
      requestId,
      () => session.handle.respondPermission(requestId, decision),
      () => this.aPermissionWasTaken(session, requestId, decision, by),
    )
  }

  /**
   * 🔴 **742 · the provider took a person's decision** — everything {@link respondPermission} did
   * after its answer, moved here whole so a decision the provider takes AFTER the host stopped
   * waiting is recorded the same way ({@link answerTheProvider}).
   */
  private aPermissionWasTaken(
    session: HostedSession,
    requestId: string,
    decision: PermissionDecision,
    by: Caller,
  ): void {
    // ⚑ **742 · "before the door returns" is the prompt path**: past the bound this runs when the
    // provider takes the decision, after the door has answered `unacknowledged` ({@link answerTheProvider}).
    // 🔴 **740 · R99 (`736` F-8) — a grant can end the plan** (the CLI's *switch to accept edits*),
    // and the ledger is told before the door returns — {@link recordPlanPhase}.
    this.recordPlanPhase(session)
    // A wholesale grant (058) becomes true INSIDE the handle, right here, and nothing else would
    // carry the news: `publishStateIfChanged` is otherwise only reached from `setApprovalMode`
    // and `send`, so a grant made mid-turn would stay invisible until the user's next message —
    // which is the one moment they no longer need telling, because by then the session has already
    // stopped asking. Same reasoning as `setApprovalMode`'s own comment; the dedupe inside makes
    // this free on every decision that grants nothing.
    this.host.publishStateIfChanged(session)
    // `requireToAnswer` has already held, so a person answered — in the window holding the
    // conversation, or from the queue where none does — before the provider was touched.
    // 🔴 **723 · R81 — a Cancel on a card raised with `cancelStopsNothing` asked nothing** (since
    // `736`, R97, every elicitation card's; until then a frame that named no turn), and the row says
    // so — {@link HostedSession.cancelsThatStopNothing}. ⚑ The press is still recorded — the request
    // WAS cancelled, and every reader that settles a card reads this row — but no fold reads it as
    // an ask: *"the host records no ask"*.
    const stopsNothing =
      decision.outcome === 'cancel' && session.cancelsThatStopNothing.has(requestId)
    session.cancelsThatStopNothing.delete(requestId)
    this.host.publishOurs(session, {
      type: 'user_decision',
      requestId,
      outcome: decision.outcome,
      by: whoDidIt(by),
      ...(stopsNothing ? { stopsNothing: true as const } : {}),
    })
    // 🔴 **638 · the work moved** — `respondPermission` closes the `aPerson` half — a card a person pressed stops being outstanding.
    // ⛔ **The `childrenOpen` half is not the only one that composes a piece's state**: `answers`
    // and `aPerson` do too, and a surface reading a row cannot tell which half moved it.
    this.host.theWorldMoved('work')
  }

  async respondUserInput(
    sessionId: string,
    requestId: string,
    response: UserInputResponse,
    by: Caller,
  ): Promise<ProviderAnswerAck> {
    // 🔴 **A question THIS APP asked is settled here too, and a PERSON is who this door is for**
    // (437). ⛔ **Without it the chain ends nowhere**: a question this app raised reaches a person —
    // because its asker ADDRESSED it there (`611`) or a parent PASSED IT UP (HO-088 §3.2) — and this
    // is the only door a person has.
    //
    // ⚑ **D-017 · R6 — found in the asker's LEDGER** ({@link theWordsOf}), running or not, so a
    // question that survived a stop is answered like any other: see
    // {@link aPersonAnswersAQuestionThisAppAsked}. ⚠️ Answered on the conversation that ASKED — a
    // caller naming another session's id finds nothing there and falls through to the provider.
    if (this.host.startupRepairs().has(sessionId)) await this.host.settleBeforeUse(sessionId)
    const asked = this.host.theWordsOf(sessionId, requestId)
    if (asked !== undefined) {
      return await this.host.aPersonAnswersAQuestionThisAppAsked(
        sessionId,
        requestId,
        asked,
        response,
        by,
      )
    }
    const over = this.host.aPersonsAnswerComesTooLate(sessionId, requestId, by)
    if (over !== null) return over
    const session = this.host.requireToAnswer(sessionId, by, requestId)
    // 🔴 **742 · `739` F-6 — bounded**, as {@link respondPermission}'s answer is. ⚠️ Only this arm:
    // the one above hands nothing to a provider and is settled before it returns.
    return await this.answerTheProvider(
      session,
      requestId,
      () => session.handle.respondUserInput(requestId, response),
      () => this.aQuestionWasTaken(session, requestId, response, by),
    )
  }

  /** 🔴 **742 · the provider took a person's answer** — {@link aPermissionWasTaken}'s twin. */
  private aQuestionWasTaken(
    session: HostedSession,
    requestId: string,
    response: UserInputResponse,
    by: Caller,
  ): void {
    this.recordPlanPhase(session)
    this.host.publishOurs(session, {
      type: 'user_decision',
      requestId,
      outcome: response.kind === 'answer' ? 'answered' : 'rejected',
      // 🔴 **477** — see the held branch above.
      by: whoDidIt(by),
    })
    // 🔴 **638 · the work moved** — `respondUserInput` closes the `answers`/`aPerson` half a provider request opened.
    // ⛔ **The `childrenOpen` half is not the only one that composes a piece's state**: `answers`
    // and `aPerson` do too, and a surface reading a row cannot tell which half moved it.
    this.host.theWorldMoved('work')
  }

  /**
   * 🔴 **742 · `739` F-6 — a person's answer to a provider is BOUNDED, as {@link interrupt}'s ask
   * is** (`settledWithin` and {@link interruptWaitMs}).
   *
   * ⛔ **The defect**: both doors awaited the adapter's answer whole, so an adapter that never
   * settled it held the person's IPC for good — the card dark, Home's *"answer sent — waiting for
   * the conversation to settle"* with nothing ever following it, and no word anywhere that the
   * provider had not taken it (standing rule 8.4). ⚠️ **Neither adapter on `main` can do it**: both
   * spend the request and write the answer synchronously (Codex's `spendRequest`, Claude's broker
   * slot), so the hang needs an adapter whose promise does not settle — which the handle's contract
   * allows (`Promise<void>`), and this door no longer depends on it not doing.
   *
   * ⚑ **`settledWithin` releases the WAITER, not the work** (709's rule). Past the bound the door
   * answers {@link AnswerUnacknowledged}, and the answer is still with the provider:
   * - **if it lands**, `taken` runs then — the `user_decision` row is written when the provider
   *   took it, which is what settles the card, so a late answer settles it as a prompt one does;
   *   ⛔ never on a life this app has put away ({@link isCurrentLife}), whose card is gone with it;
   * - **if it is refused or fails**, it is logged, never unhandled — `interrupt`'s rule. ⚠️ The
   *   person was told *not yet acknowledged*, never *taken*, so nothing said to them is false.
   *
   * ⚑ **Inside the bound, nothing changed** — measured, not assumed: a refusal is still
   * {@link refusalOf}'s, a fault still throws, and a taken answer is recorded on the SAME tick as
   * before, with the door answering one tick later than it did.
   *
   * ⛔ **Not `settledWithin` itself, and that is measured too.** The first draft raced the answer
   * through it, as `interrupt` does, and 86 tests went red: its own awaits put the `user_decision`
   * row several microtasks behind the answer, so the provider's next events reached the ledger
   * first and a turn ended with its card still outstanding. Recording on the answer's own reaction
   * brought that to 13, every one a caller that awaits this door and then acts while the turn it
   * answered is still running — which `settledWithin`'s awaits had let end first. ⚑ So the bound is
   * `settledWithin`'s shape (a timer, raced, released and never rejected) with the answer's own
   * reaction as the winner, and {@link interruptWaitMs} as its length. ⚠️ A handle that throws
   * rather than rejecting is still classified as it was.
   */
  private answerTheProvider(
    session: HostedSession,
    requestId: string,
    answer: () => Promise<void>,
    taken: () => void,
  ): Promise<ProviderAnswerAck> {
    let answering: Promise<void>
    try {
      answering = answer()
    } catch (error) {
      answering = Promise.reject(error)
    }
    return new Promise<ProviderAnswerAck>((resolve, reject) => {
      // ⚑ **Released inside the timer**, so nothing can land between the bound and the flag.
      let released = false
      const bound = setTimeout(() => {
        released = true
        resolve({ outcome: 'unacknowledged', waitedMs: this.host.interruptWaitMs() })
      }, this.host.interruptWaitMs())
      answering
        .then(
          () => {
            clearTimeout(bound)
            session.openCards.delete(requestId)
            if (!released || this.host.isCurrentLife(session)) taken()
            resolve({ outcome: 'taken' })
          },
          (error: unknown) => {
            clearTimeout(bound)
            if (released) throw error
            const refused = this.refusalOf(session.id, requestId, error)
            if (refused === null) throw error
            if (refused.outcome === 'refused' && !refused.stillOpen) {
              session.openCards.delete(requestId)
            }
            resolve(refused)
          },
        )
        .catch((error: unknown) => {
          if (!released) {
            reject(error)
            return
          }
          console.warn(
            `runtime session ${session.id}: answering ${requestId} did not complete after the host stopped waiting: ${errorMessage(error)}`,
          )
        })
    })
  }

  /**
   * 🔴 **The durable half of a plan mode the PROVIDER moved** (150).
   *
   * `endPlanMode` writes `plan_ended_at` for the provider whose plan mode ends with a button. Claude's
   * ends when the user answers the model's own `ExitPlanMode` card — and until 150 nothing ended it
   * at all, so nothing needed persisting. Now that an approval settles it, a resume has to agree:
   * `resumeSession` reads `plan_mode` and `plan_ended_at` as a PAIR (060), and without this the
   * conversation would come back planning (and, until `728`, with the read-only floor up) after the plan it proposed
   * had been approved and worked on. That is the field defect again, one relaunch later.
   *
   * ⚠️ **It reads the handle rather than the response.** Which cards move plan mode, and which way,
   * is the adapter's vocabulary; a copy of that rule here would be free to disagree with the one
   * enforcing the floor — the same reason `endPlanMode` asks the handle instead of echoing its own
   * argument. All this knows is that the effective value is not what the ledger holds.
   *
   * 🔴 **740 · R99 (`736` F-8) — and a plan the adapter settles with NO card is written down too**,
   * as the CLI's session keeps it (its transcript's `permission-mode` entries). ⚠️ **741 · R99
   * corrected** — the ruling's *"so a reopen resumes planning"* was withdrawn: a reopen LEAVES
   * planning ({@link resumeSession}); the row is written while the conversation is live, for the
   * header and for the reopen that releases it. ⛔ Since `736` (R98)
   * the model's own `EnterPlanMode` raises no card — the CLI does not ask before it — so the adapter
   * settles the plan inside its `canUseTool` and no door of this class saw it: the row stayed
   * `plan_mode = 0` and a reopen came back not planning (`728` F-12, carried into `ask`). ⚑ So this
   * compares the handle against {@link HostedSession.planAsRecorded} — what the LEDGER holds — rather
   * than against a value read before one answer, and runs on every event the conversation delivers
   * ({@link deliver}) as well as after both answer doors: the adapter's settle is followed by the
   * provider's next frame, which is the host's event for it. ⚑ **The same compare writes a plan the
   * adapter LEFT without a plan card** — the CLI's conversation grant for an edit while planning is
   * *switch to accept edits*, which ends its plan mode (`736`). ⚑ **The interactive CLI does not
   * resume planning at all** (measured, `740`'s K7: after `--continue` or `--resume` it is back in its
   * default mode, whoever started the plan, and tells the model it has left plan mode) — `740` F-1,
   * which the PM ruled on in `741`: a reopen leaves planning here too.
   *
   * ⛔ **Never over a change a person asked for and the provider has not yet taken.** A plan asked
   * for from the controls moves `requested` at once and `effective` only when a turn adopts it, and
   * its own door has already written the row ({@link setSessionSetting}); comparing `effective`
   * against the ledger in that window would write the request back OUT. So a setting still pending
   * is left alone — the adapter's own settles move both halves at once, and are never pending.
   */
  recordPlanPhase(session: HostedSession): void {
    const { effective, requested } = session.handle.settings.planMode
    if (effective !== requested) return
    if (effective === session.planAsRecorded) return
    this.host.record(
      session,
      () =>
        effective
          ? this.deps.store.startPlanMode(session.id, this.host.now())
          : this.deps.store.endPlanMode(session.id, this.host.now()),
      'provider_session',
    )
    session.planAsRecorded = effective
    this.host.publishStateIfChanged(session)
  }
}
