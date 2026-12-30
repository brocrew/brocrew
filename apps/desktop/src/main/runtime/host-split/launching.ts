import type { Provider } from '@brobot2/shared'
import { type SessionSlot, onItsWayOut } from './session-slot'
import { SessionUnavailable } from '../session-unavailable'
import { ownerName } from './whose-words'
import {
  type SessionHandle,
  type StartPhase,
  type StartPhaseSink,
  startFailureOf,
} from '@brobot2/runtime'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type { SessionEnding } from '../session-disclosures'
import type { StartAttemptOutcome, StartAttemptLine } from '../../start-attempt-line'
import { randomUUID } from 'node:crypto'
import { THE_APP_ITSELF, type Caller } from '../conversation-caller'
import type { LaunchRegistry, Launch } from '../launch-registry'
import type { HostedSession } from './hosted-session'
import type { OwedQuestion } from './deliveries'
import type { ItsLedger } from '../work-records'
import type { PieceRow } from '../../../shared/task-contracts'
import type { SessionStore } from '../../db/session-store'

/** What Launching reaches in RuntimeHost, each read only when called. */
interface LaunchingHost {
  homeLaunches(): Map<Launch, { key: string; uncertain?: boolean }>
  launches(): LaunchRegistry
  slots(): Map<string, SessionSlot>
  owedAsLastRead(): Map<string, readonly OwedQuestion[]>
  waitAsLastRead(): Map<string, ItsLedger>
  workOutAsLastRead(): Map<string, readonly PieceRow[]>
  startingForADeliveryWithNoWindow(): Set<string>
  reservingAStartFrom(): string | null
  closeDrainTimeoutMs(): number
  launchTimeouts(): Readonly<Record<Provider, { readonly fresh: number; readonly resume: number }>>
  recordStartAttempt(): ((line: StartAttemptLine) => void) | undefined
  close(sessionId: string, by: Caller): Promise<void>
  noteUserCommand(sessionId: string, command: 'closed', by: Caller): void
  finalize(session: HostedSession, ending: SessionEnding): Promise<void>
  monotonicNow(): number
  now(): number
  rejectedConnectionTermination(error: unknown, launch: Launch): Promise<void> | undefined
  keyChange(): number
  rememberHomeLaunch(provider: Provider, profileId: string, launch: Launch): void
  /** A start failed, whoever asked for it. */
  aStartFailed(sessionId: string, error: unknown): void
  aProgramDidNotStart(provider: Provider, connectionId: string, printed: string | undefined): void
  /** A reopen's launch failed, perhaps after this app stopped waiting for it. */
  aReopenFailed(sessionId: string): void
  stateMayHaveMoved(conversation: string): void
  terminationOf(handle: SessionHandle, teardown: Promise<void>, launch?: Launch): Promise<void>
  settledWithin(promise: Promise<unknown>, ms: number): Promise<boolean>
  workRunningElsewhere(): ReadonlySet<string>
  readItsEvidenceOffMain(conversation: string): void
}

type LaunchingDeps = { readonly store: Pick<SessionStore, 'recordedOne'> }

/** A conversation's start reserved, timed, awaited, given up on or cancelled, and a start that fails cleaned up. */
export class Launching {
  constructor(
    private readonly readDeps: () => LaunchingDeps,
    private readonly host: LaunchingHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): LaunchingDeps {
    return this.readDeps()
  }

  reserve(
    id: string,
    held: {
      readonly ownerId: string | null
      readonly ownerIsAPerson: boolean
      readonly commandedBy: string | null
      readonly spawnedBy: string | null
      readonly provider?: Provider
      readonly connectionId?: string
      readonly profileId: string | null
      readonly anAgentAskedForIt: boolean
    },
    launchKey: string | null,
  ): SessionSlot {
    const { ownerId, ownerIsAPerson, commandedBy, spawnedBy, profileId, anAgentAskedForIt } = held
    if (this.host.launches().closed) {
      throw new SessionUnavailable(
        'shutting-down',
        `BroCrew is shutting down, so session ${id} was not started`,
      )
    }
    const existing = this.host.slots().get(id)
    if (existing !== undefined) {
      // Torn down through EITHER door — `close()` marks the phase, a stream that ended on its own
      // only sets `finalizing`. See {@link settleTeardown}, which waits on the same two.
      if (onItsWayOut(existing)) {
        throw new SessionUnavailable(
          'still-closing',
          `session ${id} is still closing — it could not be reopened yet`,
        )
      }
      // Reserved, and the provider has not arrived. Bounded since 102 — the launch gives up on
      // itself at {@link DEFAULT_LAUNCH_TIMEOUT_MS} — so this is now a state that ENDS rather than
      // one nothing transitions out of; what it still cannot say is when, so the elapsed time
      // remains the fact worth reporting about it.
      if (existing.session === null) {
        const openingForMs = this.host.now() - existing.since
        throw new SessionUnavailable(
          'still-opening',
          `session ${id} is still opening — reserved ${openingForMs}ms ago by ` +
            `${ownerName(existing.ownerId)}, and its provider has not arrived`,
          { openingForMs },
        )
      }
      // Live. Whether this is the caller's own or somebody else's is the difference between "you
      // are already looking at this" and 062's deliberate refusal to join a second window onto a
      // session whose events go to another sink — and they must not share a sentence again.
      throw new SessionUnavailable(
        existing.ownerId === null
          ? 'held-by-nobody'
          : existing.ownerId === ownerId
            ? 'already-open'
            : 'already-open-elsewhere',
        `session is already open: ${id} (held for ${ownerName(existing.ownerId)}, asked for by ` +
          `${ownerName(ownerId)})`,
      )
    }
    if (this.host.workRunningElsewhere().has(id)) {
      throw new SessionUnavailable(
        'run-by-another-host',
        `session ${id} is being run by another RuntimeHost in this process (asked for by ` +
          `${ownerName(ownerId)})`,
      )
    }
    const unconfirmed = this.host.launches().refuse(id)
    if (unconfirmed !== null) {
      throw new SessionUnavailable(
        'not-confirmed-stopped',
        `session ${id} cannot be reopened: ${unconfirmed}`,
      )
    }
    let settle: () => void = () => {}
    const arrived = new Promise<void>((resolve) => {
      settle = resolve
    })
    const provider = held.provider ?? this.deps.store.recordedOne(id)?.provider ?? null
    const slot: SessionSlot = {
      id,
      provider,
      keyChange: this.host.keyChange(),
      ownerId,
      ownerIsAPerson,
      bornWithoutASurface: ownerId === null || anAgentAskedForIt,
      aDeliveryStartedItWithNoWindow:
        ownerId === null && this.host.startingForADeliveryWithNoWindow().has(id),
      startedFrom: this.host.reservingAStartFrom(),
      commandedBy,
      // …and the same rule, for the same reason — see {@link SessionSlot.spawnedBy}.
      spawnedBy,
      profileId,
      since: this.host.now(),
      launchKey,
      phase: 'starting',
      launch: this.host.launches().open(`session ${id}`, id),
      session: null,
      arrived,
      settle,
    }
    this.host.slots().set(id, slot)
    if (slot.provider !== null && profileId !== null)
      this.host.rememberHomeLaunch(slot.provider, profileId, slot.launch)
    this.host.stateMayHaveMoved(id)
    return slot
  }

  /** Give up a reservation that never became a session. Identity-checked, so it is safe to repeat. */
  private abandon(slot: SessionSlot): void {
    if (slot.session !== null || this.host.slots().get(slot.id) !== slot) return
    this.host.slots().delete(slot.id)
    this.host.waitAsLastRead().delete(slot.id)
    this.host.workOutAsLastRead().delete(slot.id)
    this.host.owedAsLastRead().delete(slot.id)
    this.host.stateMayHaveMoved(slot.id)
  }

  /** `error` is why the start failed; none when its reservation is only given back. */
  async cleanUpAFailedStart(slot: SessionSlot, error?: unknown): Promise<void> {
    if (error !== undefined) this.host.aStartFailed(slot.id, error)
    const failure = startFailureOf(error)
    if (
      failure?.programEnded === true &&
      !slot.launch.signal.aborted &&
      slot.provider !== null &&
      slot.connectionId !== undefined
    )
      this.host.aProgramDidNotStart(slot.provider, slot.connectionId, failure.printed)
    if (slot.session !== null) await this.host.finalize(slot.session, 'stream-failed')
    else {
      this.abandon(slot)
      this.host.launches().finish(slot.launch)
    }
  }

  whyNotOurs(slot: SessionSlot): string | null {
    // A reservation that is no longer the one in the map is not ours to complete, whoever took it.
    // Unreachable today — only `abandon` and `handBack` remove a starting slot, and both are the
    // reserver's own — but "unreachable" is not a reason to leak a provider if it ever is.
    if (this.host.slots().get(slot.id) !== slot)
      return 'lost its reservation while its provider was starting'
    if (onItsWayOut(slot)) return 'was closed while its provider was still starting'
    return null
  }

  async handBack(slot: SessionSlot, handle: SessionHandle): Promise<void> {
    // Abandon by identity so a reused id cannot unregister another session.
    this.abandon(slot)
    const closing = (async () => handle.close())().catch((error: unknown) => {
      const home = this.host.homeLaunches().get(slot.launch)
      if (home !== undefined) home.uncertain = true
      console.warn(
        `runtime session ${slot.id} failed to close while starting: ${errorMessage(error)}`,
      )
    })
    this.host.launches().finish(slot.launch, this.host.terminationOf(handle, closing, slot.launch))
    if (!(await this.host.settledWithin(closing, this.host.closeDrainTimeoutMs()))) {
      console.warn(
        `runtime session ${slot.id}: the provider arrived after the session was closed and did not ` +
          `stop within ${this.host.closeDrainTimeoutMs()}ms — a provider process may still be running`,
      )
    }
  }

  async awaitLaunch(
    slot: SessionSlot,
    opening: { readonly provider: Provider; readonly kind: 'fresh' | 'resume' },
    launch: (startPhases: StartPhaseSink) => Promise<SessionHandle>,
  ): Promise<SessionHandle> {
    // Read while the provider starts, so its scheduling evidence is there when its first job is.
    this.host.readItsEvidenceOffMain(slot.id)
    const timeoutMs = this.host.launchTimeouts()[opening.provider][opening.kind]
    const timing = this.timeTheLaunch(slot.id, opening, timeoutMs)
    // These are stages of this launch, not activity elsewhere in the provider. Replayed stages
    // cannot keep a stuck launch alive; only forward stages or a growing thread answer can.
    const phases: readonly StartPhase[] = [
      'transcript-found',
      'credentials-read',
      'rules-read',
      'boot-gate-entered',
      'boot-gate-passed',
      'spawned',
      'initialize-sent',
      'initialized',
      'boot-gate-released',
      'skills-registered',
      'thread-sent',
      'thread-answered',
      'validated',
    ]
    let furthestPhase = -1
    let mostBytes = 0
    let waiting = true
    let resetClock = (): void => {}
    let stopClock = (): void => {}
    const expiry = new Promise<'expired'>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      resetClock = () => {
        clearTimeout(timer)
        timer = setTimeout(() => {
          waiting = false
          resolve('expired')
        }, timeoutMs)
        // An unobserved launch must not keep the app alive just to reach its idle limit.
        if (typeof timer.unref === 'function') timer.unref()
      }
      stopClock = () => {
        waiting = false
        clearTimeout(timer)
      }
      resetClock()
    })
    const progress: StartPhaseSink = (phase, detail) => {
      if (!waiting) return
      timing.phase(phase, detail)
      const at = phases.indexOf(phase)
      const bytes = detail?.bytes
      const grew =
        phase === 'thread-answered' &&
        at >= furthestPhase &&
        bytes !== undefined &&
        Number.isSafeInteger(bytes) &&
        bytes > mostBytes
      if (at > furthestPhase || grew) {
        furthestPhase = Math.max(furthestPhase, at)
        if (grew) mostBytes = bytes
        resetClock()
      }
    }
    const started = (async () => launch(progress))()
    if (opening.kind === 'resume') void started.catch(() => this.host.aReopenFailed(slot.id))
    // Settled EITHER WAY, deliberately: this race asks only whether the launch is over. What it
    // answered with is `await started` below, which is the one place a rejection is reported from —
    // reporting it from here would swallow the adapter's own error.
    const over = started.then(
      () => 'over' as const,
      () => 'over' as const,
    )
    let expired: boolean
    try {
      expired = (await Promise.race([over, expiry])) === 'expired'
    } finally {
      stopClock()
    }
    if (expired) {
      timing.end('timed-out')
      this.giveUpOnLaunch(slot, started)
      const openingForMs = this.host.now() - slot.since
      throw new SessionUnavailable(
        'took-too-long',
        `session ${slot.id} was given up on: its provider made no launch progress for ` +
          `${timeoutMs}ms (reserved ${openingForMs}ms ago by ${ownerName(slot.ownerId)})`,
        { waitedForMs: timeoutMs, openingForMs },
      )
    }
    try {
      const handle = await started
      timing.end('ready')
      return handle
    } catch (error) {
      const terminated = this.host.rejectedConnectionTermination(error, slot.launch)
      if (terminated !== undefined) this.host.launches().finish(slot.launch, terminated)
      timing.end(slot.launch.signal.aborted ? 'cancelled' : 'failed')
      if (!slot.launch.signal.aborted) throw error
      throw this.stoppedWhileStarting(slot, error)
    }
  }

  /** What a start that was cancelled, or ended by a quit, is refused with. */
  stoppedWhileStarting(slot: SessionSlot, error: unknown): SessionUnavailable {
    return new SessionUnavailable(
      this.host.launches().closed ? 'shutting-down' : 'cancelled',
      `session ${slot.id} was stopped while its provider was starting: ${errorMessage(error)}`,
    )
  }

  private timeTheLaunch(
    session: string,
    opening: { readonly provider: Provider; readonly kind: 'fresh' | 'resume' },
    timeoutMs: number,
  ): { readonly phase: StartPhaseSink; readonly end: (outcome: StartAttemptOutcome) => void } {
    const write = this.host.recordStartAttempt()
    const of = {
      v: 1 as const,
      attempt: `att_${randomUUID()}`,
      session,
      provider: opening.provider,
      opening: opening.kind,
      timeoutMs,
    }
    const began = this.host.monotonicNow()
    const phases: Partial<Record<StartPhase, number>> = {}
    let lastPhase: StartPhase | null = null
    let responseBytes: number | null = null
    let ended = false
    const written = (line: StartAttemptLine): void => {
      if (write === undefined) return
      try {
        write(line)
      } catch (error) {
        console.warn(`runtime host could not write a launch's timing: ${errorMessage(error)}`)
      }
    }
    written({ ...of, stage: 'began', at: new Date(this.host.now()).toISOString() })
    return {
      phase: (phase, detail) => {
        phases[phase] = Math.round(this.host.monotonicNow() - began)
        lastPhase = phase
        if (detail?.bytes !== undefined) responseBytes = detail.bytes
      },
      end: (outcome) => {
        if (ended) return
        ended = true
        written({
          ...of,
          stage: 'ended',
          at: new Date(this.host.now()).toISOString(),
          outcome,
          elapsedMs: Math.round(this.host.monotonicNow() - began),
          phases: { ...phases },
          lastPhase,
          responseBytes,
        })
      },
    }
  }

  private giveUpOnLaunch(slot: SessionSlot, started: Promise<SessionHandle>): void {
    // Reaches the process, not the promise. See {@link ProviderRuntimeContext.signal}.
    this.host.launches().cancel(slot.launch)
    this.host.launches().finish(
      slot.launch,
      started.then(
        async (handle) => {
          // It answered after we stopped listening. Nobody else holds this handle — the caller has
          // already been told the launch failed — so it is stopped here or it is never stopped.
          console.warn(
            `runtime session ${slot.id}: its provider arrived after the launch was given up on — ` +
              'stopping it rather than registering it',
          )
          const closing = (async () => handle.close())().catch((error: unknown) => {
            const home = this.host.homeLaunches().get(slot.launch)
            if (home !== undefined) home.uncertain = true
            console.warn(
              `runtime session ${slot.id} failed to close after being given up on: ${errorMessage(error)}`,
            )
          })
          await this.host.terminationOf(handle, closing, slot.launch)
        },
        (error: unknown) => this.host.rejectedConnectionTermination(error, slot.launch),
      ),
    )
  }

  async cancelLaunch(launchKey: string, ownerId: string): Promise<boolean> {
    const slot = [...this.host.slots().values()].find(
      (candidate) =>
        candidate.launchKey === launchKey &&
        // A surfaceless launch has no window owner to match.
        candidate.ownerId === ownerId &&
        candidate.session === null &&
        !onItsWayOut(candidate),
    )
    if (slot === undefined) return false
    this.host.noteUserCommand(slot.id, 'closed', { ownerId })
    await this.host.close(slot.id, THE_APP_ITSELF)
    return true
  }
}
