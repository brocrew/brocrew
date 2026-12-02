import {
  type RuntimeEventSink,
  mayControl,
  THE_APP_ITSELF,
  type Caller,
} from '../conversation-caller'
import type { HandedPath } from '../../../shared/attachment-contracts'
import {
  type FirstMessageAnswer,
  type FirstMessageRefusal,
  type LaunchRefusal,
  type ResumedSession,
  A_FIRST_MESSAGE_IS_STARTING_IT,
  hasSomethingToSend,
  NOTHING_TO_SEND,
  type WordsKeptForItsStart,
} from '../../../shared/runtime-ipc'
import { recheckHandedPaths } from '../handed-path'
import { onItsWayOut, type SessionSlot } from './session-slot'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { aSentence } from '../session-disclosures'
import { livenessFor } from './hosted-session'
import { whyALaunchWasRefused } from '../launch-refusal'
import { somethingRunnableIsHeld } from './deliveries'
import {
  SessionUnavailable,
  unavailableOf,
  describeUnavailable,
  unavailableContextOf,
  saidOfAReopen,
} from '../session-unavailable'
import type { ArchivedConversations } from '../../archived-file'
import type { FactsAQueueCarries, TurnFacts } from '../message-records'
import type { AgentMessageKind } from '../../../shared/work-report-contracts'
import type { ReopenedEvent } from '../../../shared/conversation-events'
import type { SessionStore } from '../../db/session-store'

/** What FirstMessageStarts reaches in RuntimeHost, each read only when called. */
interface FirstMessageStartsHost {
  slots(): ReadonlyMap<string, SessionSlot>
  startsInFlight(): Map<string, Promise<string>>
  ownedWaits(): Set<{ readonly ownerId: string; released: boolean }>
  providerFailedWith(): Map<string, string>
  wakingForItsJobs(): Set<string>
  archived(): ArchivedConversations
  theOneInItsPlace(sessionId: string): string
  afterWhatArrivedFirst<T>(sessionId: string, deliver: () => Promise<T>): Promise<T>
  sendAs(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    how: (
      | { readonly facts: FactsAQueueCarries; readonly ifItLosesTheRace: 'hold-it' }
      | {
          readonly facts: TurnFacts
          readonly ifItLosesTheRace: 'pass-it-on'
          readonly says: AgentMessageKind | null
        }
    ) & { readonly onAStop?: 'start-it-again' },
  ): Promise<WordsKeptForItsStart | void>
  recordedHandover(sessionId: string, sink: RuntimeEventSink): ResumedSession
  attachHeldSession(
    sessionId: string,
    sink: RuntimeEventSink,
    how: 'attach' | 'claim',
  ): ResumedSession | null
  aPersonsWindowTakesIt(sessionId: string, window: RuntimeEventSink | null): ResumedSession | null
  stateMayHaveMoved(conversation: string): void
  restoreArchiveForADelivery(conversation: string): void
  close(sessionId: string, by: Caller): Promise<void>
  resumeSession(
    sessionId: string,
    sink: RuntimeEventSink | null,
    launchKey: string | null,
    because: ReopenedEvent['because'],
    page: 'handed-on' | 'not-read',
    restoreArchive: boolean,
  ): Promise<ResumedSession>
}

type FirstMessageStartsDeps = { readonly store: Pick<SessionStore, 'recordedOne'> }

/** A person's first message to a stopped conversation: it starts the conversation and sends the message, with its own sign-in bar and undo, and the owned wait a reopen holds for its window. */
export class FirstMessageStarts {
  /**
   * 🔴 **735 · the conversations a first message is starting right now** — {@link startAndSend}'s
   * first step: one start per conversation, whoever sends the second.
   */
  private readonly firstMessagesInFlight = new Set<string>()

  constructor(
    private readonly readDeps: () => FirstMessageStartsDeps,
    private readonly host: FirstMessageStartsHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): FirstMessageStartsDeps {
    return this.readDeps()
  }

  /** Send in arrival order, starting a stopped conversation when necessary.
   * A running conversation keeps its stream owner; a recorded view receives an updated record.
   * Only a provider started by this act may be undone when its first send fails.
   */
  async startAndSend(
    sessionId: string,
    text: string,
    sink: RuntimeEventSink,
    attachments: readonly HandedPath[] = [],
    launchKey: string | null = null,
  ): Promise<FirstMessageAnswer> {
    const notSent = (
      refusedBy: FirstMessageRefusal,
      said: string,
      cause?: unknown,
      then: { launch?: LaunchRefusal | null; running?: ResumedSession | null } = {},
    ): FirstMessageAnswer => {
      console.warn(
        `runtime host did not send ${sessionId} a person's message (${refusedBy}): ${said}`,
        ...(cause === undefined ? [] : [cause]),
      )
      return {
        notSent: {
          refusedBy,
          said,
          launch: then.launch ?? null,
          running: then.running ?? null,
        },
      }
    }
    if (this.firstMessagesInFlight.has(sessionId)) {
      return notSent('already-starting', A_FIRST_MESSAGE_IS_STARTING_IT)
    }
    this.firstMessagesInFlight.add(sessionId)
    // ⚑ **D-017 · R10 — one that could never be reopened is the one in its place**, for these words
    // as for any other message to it.
    const at = this.host.theOneInItsPlace(sessionId)
    try {
      if (!hasSomethingToSend(text, attachments.length)) {
        return notSent('before-the-start', NOTHING_TO_SEND)
      }
      const cwd =
        this.host.slots().get(at)?.session?.cwd ?? this.deps.store.recordedOne(at)?.cwd ?? null
      if (cwd !== null) {
        const handed = await recheckHandedPaths(attachments, cwd)
        if ('refusal' in handed) return notSent('before-the-start', handed.refusal)
      }
      // ⚑ **D-017 · R1 — the start and this message are ONE entry in the conversation's arrivals**
      // ({@link afterWhatArrivedFirst}): a delivery that arrives while it starts waits behind this
      // message, so the message that caused the start goes first. ⛔ Hence {@link sendAs} and not
      // {@link send} below: `send` would join the chain behind this very entry and wait on it.
      return await this.host.afterWhatArrivedFirst(at, async (): Promise<FirstMessageAnswer> => {
        const inFlight = this.host.startsInFlight().get(at)
        if (inFlight !== undefined) {
          try {
            await inFlight
          } catch {
            // The ordinary reopen below reports the launch failure.
          }
        }
        const slot = this.host.slots().get(at)
        if (slot?.session != null && !onItsWayOut(slot) && !mayControl(slot, sink)) {
          const session = slot.session
          try {
            await this.host.sendAs(at, text, sink, attachments, {
              facts: {},
              ifItLosesTheRace: 'hold-it',
            })
            return { sent: this.host.recordedHandover(at, sink) }
          } catch (error) {
            // The refusal describes the same life that was asked to send, if it still runs.
            const current = this.host.slots().get(at)
            const stillHere =
              current === slot &&
              current.session === session &&
              !onItsWayOut(current) &&
              session.handle.status() !== 'ended'
            return notSent('after-the-start', aSentence(errorMessage(error)), error, {
              running: stillHere
                ? { ...this.host.recordedHandover(at, sink), liveness: livenessFor(session) }
                : null,
            })
          }
        }
        // ⚑ A person's first message starts a conversation that was put away: it comes back from
        // the archive as a give brings it back, before the start it then joins.
        this.host.restoreArchiveForADelivery(at)
        const running =
          this.host.attachHeldSession(at, sink, 'attach') ??
          this.host.attachHeldSession(at, sink, 'claim')
        let resumed: ResumedSession
        if (running !== null) resumed = running
        else {
          try {
            resumed = await this.reopenForAPerson(at, sink, launchKey, 'message')
          } catch (error) {
            return notSent('the-start', errorMessage(error), error, {
              launch: whyALaunchWasRefused(error),
            })
          }
        }
        return this.sendTheFirstMessage(
          resumed.sessionId,
          text,
          sink,
          attachments,
          resumed,
          notSent,
        )
      })
    } finally {
      this.firstMessagesInFlight.delete(sessionId)
    }
  }

  /**
   * ⚑ **D-017 · R1 — {@link startAndSend}'s send and its undo**, inside its one arrivals entry:
   * the send, as the person's own, and — when only the started conversation could refuse it — the
   * start undone.
   */
  private async sendTheFirstMessage(
    sessionId: string,
    text: string,
    sink: RuntimeEventSink,
    attachments: readonly HandedPath[],
    resumed: ResumedSession,
    notSent: (
      refusedBy: FirstMessageRefusal,
      said: string,
      cause?: unknown,
      then?: { launch?: LaunchRefusal | null; running?: ResumedSession | null },
    ) => FirstMessageAnswer,
  ): Promise<FirstMessageAnswer> {
    // ⚑ **The slot this start made, taken in the run the reopen answered in** — the undo acts on
    // it and on no other.
    const started = this.host.slots().get(sessionId)
    try {
      await this.host.sendAs(sessionId, text, sink, attachments, {
        facts: {},
        ifItLosesTheRace: 'hold-it',
      })
    } catch (error) {
      // ⚑ **One this act attached or took was running before this message**: nothing it did is
      // this door's to undo, and a stop would stop what started it.
      if (resumed.handover !== 'attached') {
        await this.undoAStartNoMessageReached(sessionId, started)
      }
      const slot = this.host.slots().get(sessionId)
      const stillHere =
        slot !== undefined &&
        slot === started &&
        slot.session !== null &&
        !onItsWayOut(slot) &&
        slot.ownerId === sink.ownerId
      // ⚑ **D-017 — a provider that failed between the start and the send is what refused it**:
      // its own words, never the door's *unknown session* about the slot the failure took away.
      // ⚑ **D-017b · led by what happened to the message**, never by a stop (`05` rule 5).
      const failedWith = this.host.providerFailedWith().get(sessionId)
      const why =
        failedWith === undefined ? errorMessage(error) : `Your message did not go in: ${failedWith}`
      // ⚑ Handed back as the refusal left it, not as it was attached: the refusal can change what its
      // window draws (a moved sign-in's bar), and the window takes this in place of what was
      // published meanwhile.
      const running = stillHere ? (slot?.session ?? null) : null
      return notSent('after-the-start', aSentence(why), error, {
        running: running === null ? null : { ...resumed, liveness: livenessFor(running) },
      })
    }
    return { sent: resumed }
  }

  /**
   * ⚑ **D-017 · R1 — a person's own Reopen, inside {@link ensureRunning}'s single flight**: a start
   * already in flight is joined, and then the window takes what it started (R5) or attaches its own;
   * otherwise this start is the one every delivery joins. ⚑ The window's Reopen and its first
   * message ({@link startAndSend}) both start through here.
   *
   * If the record already names a conversation in its place, reopen that conversation.
   */
  async reopenForAPerson(
    sessionId: string,
    sink: RuntimeEventSink,
    launchKey: string | null,
    intent: 'reopen' | 'message' = 'reopen',
  ): Promise<ResumedSession> {
    const at = this.host.theOneInItsPlace(sessionId)
    const restoreArchive = intent === 'reopen'
    const inFlight = this.host.startsInFlight().get(at)
    if (inFlight !== undefined) {
      // ⚑ **D-029 · and a person's, a wake-up's start** — {@link ensureRunning}'s rule.
      this.host.wakingForItsJobs().delete(at)
      const ran = await inFlight
      return (
        (restoreArchive && this.host.archived().has(ran)
          ? null
          : this.host.aPersonsWindowTakesIt(ran, sink)) ??
        (await this.host.resumeSession(
          ran,
          sink,
          launchKey,
          undefined,
          'handed-on',
          restoreArchive,
        ))
      )
    }
    const start = this.host.resumeSession(
      at,
      sink,
      launchKey,
      undefined,
      'handed-on',
      restoreArchive,
    )
    const joined = start.then((resumed) => resumed.sessionId)
    this.host.startsInFlight().set(at, joined)
    // ⚑ **D-019** — {@link ensureRunning}'s marks, for a person's start.
    this.host.stateMayHaveMoved(at)
    const done = (): void => {
      if (this.host.startsInFlight().get(at) !== joined) return
      this.host.startsInFlight().delete(at)
      this.host.stateMayHaveMoved(at)
    }
    void joined.then(done, done)
    return start
  }

  /**
   * ⚑ **{@link startAndSend}'s undo — stop what a person's message started when the message itself
   * did not go.** ⚑ **Only the start this act made, still running, with nothing but it in there**:
   * a provider that ended as it started or a stop already under way is that stop's; a slot that is
   * not this act's own is somebody else's; and a conversation another message has reached — a turn
   * under way, something held for it, a flush in flight — is running for that sender now. ⚑ The
   * app's own stop ({@link THE_APP_ITSELF}): a stop ends nothing, and the next message starts it
   * again.
   */
  private async undoAStartNoMessageReached(
    sessionId: string,
    started: SessionSlot | undefined,
  ): Promise<void> {
    const slot = this.host.slots().get(sessionId)
    if (slot === undefined || slot !== started || slot.session === null || onItsWayOut(slot)) return
    const session = slot.session
    if (
      session.handle.status() !== 'idle' ||
      somethingRunnableIsHeld(session) ||
      session.flushing !== null
    )
      return
    try {
      await this.host.close(sessionId, THE_APP_ITSELF)
    } catch (error) {
      console.warn(
        `runtime host could not stop ${sessionId}, started for a message that was refused: ${errorMessage(
          error,
        )}`,
      )
    }
  }

  /**
   * Claim ownership of work that has not reached a slot yet — synchronous, and it must stay so.
   *
   * The value is a fresh object rather than the owner id: two reopens from one window are two waits,
   * and {@link ownedWaits}`.delete` has to remove the caller's own.
   *
   * ⚠️ **Only a SURFACE registers one** (652): a reopen with no sink has no departure that could
   * release it, so {@link resumeSession} registers nothing rather than a wait under an owner id no
   * release will ever name.
   */
  beginOwnedWait(ownerId: string): { readonly ownerId: string; released: boolean } {
    const waiting = { ownerId, released: false }
    this.host.ownedWaits().add(waiting)
    return waiting
  }

  /**
   * Refuse work whose surface was released while it waited.
   *
   * ⚠️ **A throw and not a silent return**, for `SessionUnavailable`'s own reason: the caller is a
   * command with a reply, and the reply — read by a replacement document or by nobody — has to say
   * what happened rather than describe a session that was never opened.
   */
  assertSurfaceIsStillThere(
    waiting: { readonly ownerId: string; released: boolean },
    sessionId: string,
  ): void {
    if (!waiting.released) return
    throw new SessionUnavailable(
      'surface-gone',
      `session ${sessionId} was not reopened: ${waiting.ownerId} was released while the reopen ` +
        'was waiting for a teardown, so the document that asked for it no longer exists',
    )
  }

  /**
   * **085's cure, on the class 085 never reached** (100).
   *
   * `RuntimeHost.refuseAnswer` logs the adapter's full diagnostic and throws a hand-written, id-free
   * sentence in its place, because *"he should never see a request key"*. Every refusal in the
   * open/reopen class was a plain `throw new Error` with the id interpolated in — which is why the
   * report reads `session is already open: sess_53d78fdf-3e9b-4b80-bbd0-dce624508cbd`.
   *
   * The raw text still goes to the log, in full, including the ids and the elapsed times that make
   * it diagnosable. What crosses IPC is the sentence.
   *
   * ⚠️ **It does NOT reach the ledger, and that is a limit rather than a decision.** 085's refusals
   * belong to a live session with an open ledger to write to; a refused reopen has no session at
   * all — that is what it is refusing to make — so there is nothing to append to without inventing
   * a row. The log is the whole durable record of one of these.
   *
   * Anything that is not a {@link SessionUnavailable} passes through untouched: it is not this
   * function's business to invent a sentence for a failure it does not recognise.
   */
  refusalTranslated(error: unknown, refused = 'open a session'): unknown {
    const reason = unavailableOf(error)
    if (reason === null) return error
    console.warn(`runtime host refused to ${refused}: ${errorMessage(error)}`)
    // ⚑ **657 · the original rides along as `cause`**, so a caller that classifies by TYPE — `give_work`
    // answering a failed launch — still can. ⛔ The message is unchanged, and Electron sends a person
    // the message, not the cause.
    return new Error(describeUnavailable(reason, unavailableContextOf(error)), { cause: error })
  }

  /**
   * The same translation for a synchronous refusal, so the two cannot drift apart — ⚑ said of a
   * reopen when `reopening` is set (`716`, {@link saidOfAReopen}).
   */
  refusalsTranslated<T>(run: () => T, reopening = false): T {
    try {
      return run()
    } catch (error) {
      throw this.refusalTranslated(reopening ? saidOfAReopen(error) : error)
    }
  }
}
