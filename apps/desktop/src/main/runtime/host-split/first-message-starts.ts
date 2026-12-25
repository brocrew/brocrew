import {
  type RuntimeEventSink,
  mayControl,
  THE_APP_ITSELF,
  type Caller,
} from '../conversation-caller'
import type { HandedPath } from '../../../shared/attachment-contracts'
import {
  type FirstMessageAnswer,
  type ConversationStartChoice,
  type FirstMessageRefusal,
  type LaunchRefusal,
  type ResumedSession,
  A_FIRST_MESSAGE_IS_STARTING_IT,
  type WordsKeptForItsStart,
} from '../../../shared/runtime-ipc'
import { hasSomethingToSend, NOTHING_TO_SEND } from '../../../shared/something-to-send'
import { recheckHandedPaths } from '../handed-path'
import { onItsWayOut, type SessionSlot } from './session-slot'
import { startFailureOf } from '@brobot2/runtime'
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
import type { ReopenAndAttach } from './reopen-and-attach'
import type { QueuedDeliveries } from './queued-deliveries'
import { WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS } from './whose-words'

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
  queueAs: QueuedDeliveries['queueAs']
  recordedHandover(sessionId: string, sink: RuntimeEventSink): ResumedSession
  attachHeldSession: ReopenAndAttach['attachHeldSession']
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
    choice?: ConversationStartChoice,
  ): Promise<ResumedSession>
}

type FirstMessageStartsDeps = { readonly store: Pick<SessionStore, 'recordedOne'> }

/** A person's first message to a stopped conversation: it starts the conversation and sends the message, with its own sign-in bar and undo, and the owned wait a reopen holds for its window. */
export class FirstMessageStarts {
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
    choice?: ConversationStartChoice,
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
      const detail = startFailureOf(cause)?.printed
      return {
        notSent: {
          refusedBy,
          said,
          ...(detail === undefined ? {} : { detail }),
          launch: then.launch ?? null,
          running: then.running ?? null,
        },
      }
    }
    if (this.firstMessagesInFlight.has(sessionId)) {
      return notSent('already-starting', A_FIRST_MESSAGE_IS_STARTING_IT)
    }
    this.firstMessagesInFlight.add(sessionId)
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
            await this.sendBehindWhatWaits(at, text, sink, attachments)
            return { sent: this.host.recordedHandover(at, sink) }
          } catch (error) {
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
        this.host.restoreArchiveForADelivery(at)
        const running =
          this.host.attachHeldSession(at, sink, 'attach') ??
          this.host.attachHeldSession(at, sink, 'claim')
        let resumed: ResumedSession
        if (running !== null) resumed = running
        else {
          try {
            resumed = await this.reopenForAPerson(at, sink, launchKey, 'message', choice)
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

  /** What waits here was written first and is only now being prepared, so this message goes after it. */
  private async sendBehindWhatWaits(
    sessionId: string,
    text: string,
    sink: RuntimeEventSink,
    attachments: readonly HandedPath[],
  ): Promise<void> {
    const session = this.host.slots().get(sessionId)?.session ?? null
    if (session === null || !somethingRunnableIsHeld(session)) {
      await this.host.sendAs(sessionId, text, sink, attachments, {
        facts: {},
        ifItLosesTheRace: 'hold-it',
      })
      return
    }
    await this.host.queueAs(
      sessionId,
      text,
      sink,
      attachments,
      'work',
      {},
      WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
      'after-a-lost-race',
    )
  }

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
    const started = this.host.slots().get(sessionId)
    try {
      await this.sendBehindWhatWaits(sessionId, text, sink, attachments)
    } catch (error) {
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
      const why = this.host.providerFailedWith().get(sessionId) ?? errorMessage(error)
      const running = stillHere ? (slot?.session ?? null) : null
      return notSent('after-the-start', aSentence(why), error, {
        running: running === null ? null : { ...resumed, liveness: livenessFor(running) },
      })
    }
    return { sent: resumed }
  }

  async reopenForAPerson(
    sessionId: string,
    sink: RuntimeEventSink,
    launchKey: string | null,
    intent: 'reopen' | 'message' = 'reopen',
    choice?: ConversationStartChoice,
  ): Promise<ResumedSession> {
    const at = this.host.theOneInItsPlace(sessionId)
    const restoreArchive = intent === 'reopen'
    const inFlight = this.host.startsInFlight().get(at)
    if (inFlight !== undefined) {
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
          choice,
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
      choice,
    )
    const joined = start.then((resumed) => resumed.sessionId)
    this.host.startsInFlight().set(at, joined)
    this.host.stateMayHaveMoved(at)
    const done = (): void => {
      if (this.host.startsInFlight().get(at) !== joined) return
      this.host.startsInFlight().delete(at)
      this.host.stateMayHaveMoved(at)
    }
    void joined.then(done, done)
    return start
  }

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

  beginOwnedWait(ownerId: string): { readonly ownerId: string; released: boolean } {
    const waiting = { ownerId, released: false }
    this.host.ownedWaits().add(waiting)
    return waiting
  }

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

  refusalTranslated(error: unknown, refused = 'open a session'): unknown {
    const reason = unavailableOf(error)
    if (reason === null) return error
    console.warn(`runtime host refused to ${refused}: ${errorMessage(error)}`)
    return new Error(describeUnavailable(reason, unavailableContextOf(error)), { cause: error })
  }

  refusalsTranslated<T>(run: () => T, reopening = false): T {
    try {
      return run()
    } catch (error) {
      throw this.refusalTranslated(reopening ? saidOfAReopen(error) : error)
    }
  }
}
