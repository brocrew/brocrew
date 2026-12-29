import type { HostedSession, WordsForTheNextStart } from './hosted-session'
import type { WorkRecoveryEvent } from '../../../shared/reconciliation-contracts'
import { errorMessage } from '@brobot2/runtime/wire-values'
import {
  aRefusedLoginStoppedText,
  aTurnARefusedLoginCutText,
  thePickThatComesFirst,
  type WhatAFailedTurnWasFor,
} from '../session-disclosures'
import { isRunnableHeldMessage, type IntoItsLedger, type WhereHeldWordsWait } from './deliveries'
import { providerAuthPolicies } from '../../providers/index'
import { ItsSignInMovedOn } from './sign-ins'
import { onItsWayOut, type SessionSlot } from './session-slot'
import { ITS_REOPEN_ON_THE_NEW_LOGIN_FAILED } from './wakes-and-restarts'
import {
  type Caller,
  aPersonIsAsking,
  THE_APP_ITSELF,
  type RuntimeEventSink,
} from '../conversation-caller'
import type { WhatAReopenWaitsFor, RefusedInputReference, RefusedTurnContinuation } from './reopens'
import { scheduleHeld, somethingRunning } from '../../../shared/agent-state'
import { providerDescriptor, type Provider } from '@brobot2/shared'
import type { ReopenQueue } from '../reopen-queue'
import { TurnInProgress, type SessionAccount } from '@brobot2/runtime'
import type { AppNotice } from '../../../shared/app-notice'
import type { FactsAQueueCarries } from '../message-records'
import type { MailboxKind, ReopenedEvent } from '../../../shared/conversation-events'
import { theMessagesOf, type ResumedSession } from '../../../shared/runtime-ipc'
import { thePiecesTheTurnNames } from '../../../shared/piece-fold'
import type { QueuedMessage } from '../queued-message'
import type { LaunchRegistry } from '../launch-registry'
import type { SessionStore } from '../../db/session-store'
import type { RuntimeHostDeps } from '../host-dependencies'
import { logInfo } from '../../logging/log'

/** What SignInReopens reaches in RuntimeHost, each read only when called. */
interface SignInReopensHost {
  identityOf(session: HostedSession): Promise<string | null>
  /** The account its program named for the login this life started on. */
  accountNamedFor(session: HostedSession): SessionAccount | undefined
  slots(): ReadonlyMap<string, SessionSlot>
  launches(): LaunchRegistry
  aReopenIsBeingDecidedFor(): Map<string, number>
  renewedForItsReopen(): Set<string>
  rejectedMachineLogins(): Map<string, object>
  heldAtAStop(): Map<string, QueuedMessage[]>
  now(): number
  keptStopped(sessionId: string): boolean
  signInReopens(): ReopenQueue
  writeIntoItsLedger(sessionId: string, row: IntoItsLedger, landed?: () => void): void
  timedReopen<T>(
    phase:
      | 'runtime sign-in reopen close'
      | 'runtime sign-in held resume'
      | 'runtime sign-in renewed resume',
    work: () => T,
  ): T
  runsNow(sessionId: string): boolean
  aSignInChanged(
    provider: Provider,
    lifeSince: number,
    oldTag: string | null,
    reporter: string,
  ): void
  withProviderLaunch<T>(what: string, run: () => T | Promise<T>): Promise<T>
  whatACarryOnWouldAnswer(life: HostedSession, onlyAGive?: boolean): RefusedInputReference | null
  theServicesPieceToGoOnWith(
    conversation: string,
    piecesItNamed: readonly string[],
  ): string | false | null
  startForWhatItHeld(session: HostedSession): Promise<void>
  somethingIsOnItsWayTo(session: HostedSession): boolean
  resumeSession(
    sessionId: string,
    sink: RuntimeEventSink | null,
    launchKey?: string | null,
    because?: ReopenedEvent['because'],
    page?: 'handed-on' | 'not-read',
    restoreArchive?: boolean,
  ): Promise<ResumedSession>
  refusedLoginOfSession(session: HostedSession): string | null
  reconcileWork(holders?: ReadonlySet<string>): void
  letGoOfItsMissedJobs(conversation: string, why: string, notice?: AppNotice): boolean
  itsReopenDidNotHelp(session: HostedSession): boolean
  holdUntilItStarts(
    sessionId: string,
    text: string,
    facts: FactsAQueueCarries,
    kind?: MailboxKind,
    kept?: (where: WhereHeldWordsWait, id?: string) => void,
    id?: string,
    left?: WordsForTheNextStart,
  ): void
  forgetARefusedLogin(key: string | null, provider: Provider): boolean
  carryOnAfterARepair(
    sessionId: string,
    decided: RefusedInputReference,
    continuation?: RefusedTurnContinuation,
  ): Promise<'after-resume' | undefined>
  aReopenIsDecided(sessionId: string): void
  close(sessionId: string, by: Caller): Promise<void>
}

type SignInReopensDeps = Pick<RuntimeHostDeps, 'door'> & {
  readonly store: Pick<
    SessionStore,
    | 'findLive'
    | 'newestOfType'
    | 'reconciliationDrivenByTurn'
    | 'reconciliationRecovery'
    | 'theNewestTurn'
  >
}

/** Reopening a conversation on a renewed sign-in: the reopen itself, the words it carries, and what it waits for. */
export class SignInReopens {
  /** What a changed sign-in cut, by conversation, with the row that opened that turn. */
  private readonly cutTurns = new Map<
    string,
    { readonly opened: number; readonly wasFor: WhatAFailedTurnWasFor }
  >()

  constructor(
    private readonly readDeps: () => SignInReopensDeps,
    private readonly host: SignInReopensHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): SignInReopensDeps {
    return this.readDeps()
  }

  /**
   * What whatever starts the next turn says first, where a changed sign-in cut the last one: null
   * once a turn has gone in since, and where that turn's task has ended or a service is on another.
   */
  howItsTurnWasCut(session: HostedSession): string | null {
    const cut = this.cutTurns.get(session.id)
    if (cut === undefined) return null
    const opened = this.deps.store.newestOfType?.(session.id, 'user_turn')?.event
    const named = opened?.type === 'user_turn' ? thePiecesTheTurnNames(theMessagesOf(opened)) : []
    if (
      this.host.whatACarryOnWouldAnswer(session)?.opened === cut.opened &&
      this.host.theServicesPieceToGoOnWith(session.id, named) !== false
    )
      return aTurnARefusedLoginCutText(cut.wasFor, this.host.now(), session.provider)
    this.cutTurns.delete(session.id)
    return null
  }

  async doReopenOnARenewedSignIn(session: HostedSession): Promise<void> {
    if (session.diedOnAStaleSignIn !== true) return
    // Before the renewal, since words can start the conversation while that still runs.
    const cutFor = session.whatItsFailedTurnWasFor
    if (session.renewItsRejectedLogin === true && cutFor?.words === true) {
      const cut = this.host.whatACarryOnWouldAnswer(session)
      if (cut !== null) this.cutTurns.set(session.id, { opened: cut.opened, wasFor: cutFor })
    }
    if (!this.host.aReopenIsBeingDecidedFor().has(session.id)) return
    let recovery: WorkRecoveryEvent | null = null
    try {
      const turn = this.deps.store.theNewestTurn(session.id)
      if (turn !== null) {
        recovery = {
          type: 'work_recovery',
          turn,
          since: this.host.now(),
          pieces: this.deps.store.reconciliationDrivenByTurn(session.id, turn),
          phase: 'pending',
        }
        this.host.writeIntoItsLedger(session.id, recovery)
      }
    } catch (error) {
      console.warn(`runtime host could not record its sign-in recovery: ${errorMessage(error)}`)
    }
    let held = false
    let renewedAt: number | null = null
    const carried = this.host.heldAtAStop().get(session.id)?.some(isRunnableHeldMessage) === true
    let attempted = false
    let waitsForResume = false
    try {
      if (this.host.launches().closed || this.host.keptStopped(session.id)) return
      await this.host.signInReopens().run(async () => {
        if (
          this.host.launches().closed ||
          this.host.keptStopped(session.id) ||
          !this.host.aReopenIsBeingDecidedFor().has(session.id)
        )
          return
        // A rejection can precede local expiry; an already replaced token needs no helper run.
        const { renewal } = session
        const rejected = session.renewItsRejectedLogin === true
        const movedBeforeRenewal = rejected && (await session.handle.checkSignIn?.()) === true
        const renew = rejected ? renewal?.renewRejected : renewal?.renew
        const renewed =
          !movedBeforeRenewal &&
          renewal !== undefined &&
          renew !== undefined &&
          (await this.host.withProviderLaunch(renewal.launchLabel, renew)) === 'renewed'
        if (
          this.host.launches().closed ||
          this.host.keptStopped(session.id) ||
          !this.host.aReopenIsBeingDecidedFor().has(session.id)
        )
          return
        if ((await session.handle.checkSignIn?.()) !== true) return
        // On another account only a person has the work go on. Where only the program can name it,
        // it is asked once the conversation runs on the new login.
        const { copy } = providerAuthPolicies[session.provider]
        const maybeSameAccount =
          copy.goesOnUnlessAnotherAccountIsNamed === true ||
          (await session.handle.signInIsTheSameAccount?.()) === true
        const refusedLogin = this.host.refusedLoginOfSession(session)
        if (
          rejected &&
          refusedLogin !== null &&
          this.host.rejectedMachineLogins().get(refusedLogin) === session.rejectedLoginToRenew
        ) {
          this.host.forgetARefusedLogin(refusedLogin, session.provider)
        }
        this.host.aSignInChanged(
          session.provider,
          session.lifeSince,
          session.handle.signInTag?.() ?? null,
          session.id,
        )
        renewedAt = this.host.now()
        if (!this.host.aReopenIsBeingDecidedFor().has(session.id)) return
        const wasFor = session.whatItsFailedTurnWasFor
        if (wasFor !== undefined && !wasFor.words) {
          this.host.holdUntilItStarts(
            session.id,
            aRefusedLoginStoppedText(wasFor, this.host.now(), session.provider),
            {
              appNotice: 'a-turn-a-refused-login-stopped',
            },
          )
          held = true
        }
        if (this.host.slots().has(session.id)) return
        if (this.host.keptStopped(session.id)) return
        // A turn refused on a login replaced by the same account's goes on once it has looked at
        // what it did. An account change can carry only an accepted give on; the thread retains its
        // input. A carried-on turn is never retried.
        const failedRef = session.handle.ref
        const recordedRef = this.deps.store.findLive(session.id)?.ref
        const sameFailedThread =
          failedRef !== null &&
          recordedRef?.provider === failedRef.provider &&
          recordedRef.sessionId === failedRef.sessionId &&
          recordedRef.cwd === failedRef.cwd &&
          recordedRef.rotation === failedRef.rotation
        const looksFirst = maybeSameAccount && sameFailedThread
        const account =
          looksFirst && copy.continuationNeedsAccount
            ? await this.host.identityOf(session)
            : undefined
        const carryOn =
          (looksFirst ||
            (!rejected &&
              copy.carriesAcceptedAfterAccountChange &&
              session.itsSignInMovedOn === true)) &&
          session.itCarriedOnAfterARepair !== true &&
          wasFor?.words === true
            ? this.host.whatACarryOnWouldAnswer(session, !looksFirst)
            : null
        const watching = session.sink.alive && session.sink.aPersonIsBehindIt ? session.sink : null
        if (renewed) this.host.renewedForItsReopen().add(session.id)
        try {
          attempted = true
          await this.host.timedReopen('runtime sign-in renewed resume', () =>
            this.host.resumeSession(
              session.id,
              watching,
              null,
              'the-sign-in-was-renewed',
              'not-read',
            ),
          )
        } finally {
          this.host.renewedForItsReopen().delete(session.id)
        }
        if (carryOn !== null)
          waitsForResume =
            (await this.host.carryOnAfterARepair(
              session.id,
              carryOn,
              looksFirst && failedRef !== null && wasFor !== undefined
                ? {
                    text: aTurnARefusedLoginCutText(wasFor, this.host.now(), session.provider),
                    ref: failedRef,
                    account,
                    namedAccount: this.host.accountNamedFor(session),
                  }
                : undefined,
            )) === 'after-resume'
      })
      if (renewedAt !== null) this.theLoginWasRenewed(session.provider, renewedAt)
    } catch (error) {
      const raced = this.host.slots().get(session.id)
      if (raced !== undefined && raced.session === null && !onItsWayOut(raced)) {
        await raced.arrived
      }
      if (!this.host.runsNow(session.id)) {
        console.warn(
          `runtime host could not reopen ${session.id} on the renewed sign-in: ${errorMessage(error)}`,
        )
      }
    } finally {
      if (
        !attempted &&
        carried &&
        !this.host.launches().closed &&
        !this.host.slots().has(session.id)
      ) {
        await this.host
          .signInReopens()
          .run(() =>
            this.host.timedReopen('runtime sign-in held resume', () =>
              this.host.startForWhatItHeld(session),
            ),
          )
      }
      if (held && !this.host.slots().has(session.id) && !this.host.keptStopped(session.id)) {
        this.host.letGoOfItsMissedJobs(
          session.id,
          ITS_REOPEN_ON_THE_NEW_LOGIN_FAILED,
          'a-turn-a-refused-login-stopped',
        )
      }
      const decided = (): void => {
        if (recovery !== null) {
          try {
            // A turn refused meanwhile has its own record, and the newest one is what is read.
            if (this.deps.store.reconciliationRecovery(session.id)?.turn === recovery.turn)
              this.host.writeIntoItsLedger(session.id, {
                ...recovery,
                phase: this.howItsReopeningEnded(recovery, session.id, attempted),
                ...(waitsForResume ? { waitsForResume: true as const } : {}),
              })
          } catch (error) {
            console.warn(
              `runtime host could not record its sign-in recovery: ${errorMessage(error)}`,
            )
          }
        }
        this.host.aReopenIsDecided(session.id)
        this.host.reconcileWork(new Set([session.id]))
      }
      const starting = this.host.slots().get(session.id)
      if (starting !== undefined && starting.session === null && !onItsWayOut(starting)) {
        void starting.arrived.then(decided, decided)
      } else decided()
    }
  }

  private howItsReopeningEnded(
    { turn }: WorkRecoveryEvent,
    conversation: string,
    attempted: boolean,
  ): 'sent' | 'declined' | 'failed' {
    if (attempted && !this.host.runsNow(conversation)) return 'failed'
    return this.deps.store.theNewestTurn(conversation) === turn ? 'declined' : 'sent'
  }

  /** Resume came, or a stop before it: its cut turn has had its go. */
  itNoLongerWaitsForResume(conversation: string): void {
    try {
      const recovery = this.deps.store.reconciliationRecovery(conversation)
      if (recovery === null || recovery.phase === 'pending') return
      this.host.writeIntoItsLedger(conversation, {
        ...recovery,
        phase: this.howItsReopeningEnded(recovery, conversation, true),
      })
    } catch (error) {
      console.warn(
        `runtime host could not record how ${conversation} went on after Resume: ${errorMessage(error)}`,
      )
    }
  }

  /** What a refused turn is recorded with: until something has it go on, it waits for the person. */
  theWaitOfItsRefusedTurn(conversation: string, at: number): WorkRecoveryEvent | null {
    try {
      const turn = this.deps.store.theNewestTurn(conversation)
      if (turn === null) return null
      return {
        type: 'work_recovery',
        turn,
        since: at,
        pieces: this.deps.store.reconciliationDrivenByTurn(conversation, turn),
        phase: 'declined',
      }
    } catch (error) {
      console.warn(
        `runtime host could not read what the refused turn of ${conversation} was on: ${errorMessage(error)}`,
      )
      return null
    }
  }

  /** Moves the idle conversations off the old login, away from whoever renewed it, which must not wait. */
  theLoginWasRenewed(provider: Provider, since: number): void {
    void this.reopenTheIdleOnTheNewLogin(provider, since).catch((error: unknown) =>
      console.warn(`runtime host could not move its idle conversations: ${errorMessage(error)}`),
    )
  }

  /**
   * Card 1377: a Claude process keeps the token it started with, and a turn it starts itself (a
   * scheduled wake-up, a finished background command) goes out on it with no gate to catch it. So
   * once a renewal has moved the login, every other idle conversation that began before it and is
   * still on the old one is reopened now, not at its next send. Every conversation that recovers
   * from that renewal starts a round of this, so the time alone would reopen again what an earlier
   * round moved. One with a turn, held words, background work, a scheduled job or “Allow for this
   * conversation” approvals is left as it is: a reopen would end that work or those approvals, and
   * it is recovered as before if its token fails first. The reopen says nothing in the conversation,
   * since it costs the person nothing; one that fails is counted in the log line and warned of, and
   * the conversation is then as an ended one is.
   */
  async reopenTheIdleOnTheNewLogin(provider: Provider, since: number): Promise<void> {
    // Only where a login change reaches every life: elsewhere only the lives on that sign-in move.
    if (providerDescriptor(provider).signIn.changeReaches !== 'every-life') return
    const counts = { reopened: 0, left: 0, failed: 0 }
    for (const { session } of [...this.host.slots().values()]) {
      if (
        session === null ||
        session.provider !== provider ||
        session.lifeSince >= since ||
        !this.deps.door.reachedByTheProgramLogin(session.provider).has(session.connection.id)
      )
        continue
      counts[await this.reopenIfIdleOnTheOldLogin(session)]++
    }
    logInfo(
      'sign-in',
      `the ${provider} login was renewed; ${counts.reopened} idle conversations reopened on it, ${counts.left} left as they were (busy, holding work or approvals, or not found on the old one)` +
        (counts.failed === 0 ? '' : `, ${counts.failed} could not be reopened`),
    )
  }

  private isIdleWithNothingPending(session: HostedSession): boolean {
    return (
      !this.host.launches().closed &&
      !this.host.keptStopped(session.id) &&
      this.host.slots().get(session.id)?.session === session &&
      this.whatAReopenWaitsFor(session) === null &&
      !this.holdsAJobOrAnApproval(session)
    )
  }

  private holdsAJobOrAnApproval(session: HostedSession): boolean {
    return scheduleHeld(session.scheduled) || session.grantedForTheConversation === true
  }

  /** Whether a reopen now would end what this conversation runs, plans or was allowed. */
  aReopenWouldEndSomething(session: HostedSession): boolean {
    return (
      session.handle.status() !== 'idle' ||
      session.handle.settings.planMode.requested ||
      somethingRunning(session.background) ||
      this.holdsAJobOrAnApproval(session)
    )
  }

  /** A reopen the person is told nothing of: it has no reason said, so the conversation draws no line. */
  private async reopenIfIdleOnTheOldLogin(
    session: HostedSession,
  ): Promise<'reopened' | 'left' | 'failed'> {
    let outcome: 'reopened' | 'left' = 'left'
    try {
      await this.host.signInReopens().run(async () => {
        // Asked of an idle one only: a busy one is recovered on its own.
        if (!this.isIdleWithNothingPending(session)) return
        if ((await session.handle.checkSignIn?.()) !== true) return
        if (!this.isIdleWithNothingPending(session)) return
        const watching = session.sink.alive && session.sink.aPersonIsBehindIt ? session.sink : null
        await this.host.timedReopen('runtime sign-in reopen close', () =>
          this.host.close(session.id, THE_APP_ITSELF),
        )
        await this.host.timedReopen('runtime sign-in renewed resume', () =>
          this.host.resumeSession(session.id, watching, null, undefined, 'not-read'),
        )
        outcome = 'reopened'
      })
    } catch (error) {
      console.warn(
        `runtime host could not reopen ${session.id} on the renewed login: ${errorMessage(error)}`,
      )
      return 'failed'
    }
    return outcome
  }

  aReopenCarriesIt(error: unknown, by: Caller, session: HostedSession): boolean {
    if (error instanceof TurnInProgress && thePickThatComesFirst(session) !== null) return true
    if (!(error instanceof ItsSignInMovedOn)) return false
    return !aPersonIsAsking(by) || !this.host.itsReopenDidNotHelp(session)
  }

  whatAReopenWaitsFor(session: HostedSession): WhatAReopenWaitsFor | null {
    const status = session.handle.status()
    if (status === 'waiting_permission') return 'a-person'
    if (
      status !== 'idle' ||
      session.holdingQueue > 0 ||
      session.handingOver.length > 0 ||
      this.host.somethingIsOnItsWayTo(session)
    ) {
      return 'its-turn'
    }
    if (session.handle.settings.planMode.requested && session.nextConnectionPick() === undefined)
      return 'its-planning'
    if (somethingRunning(session.background)) return 'its-background-work'
    return null
  }
}
