import type { HostedSession, WordsForTheNextStart } from './hosted-session'
import type { WorkRecoveryEvent } from '../../../shared/reconciliation-contracts'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { aRefusedLoginStoppedText } from '../session-disclosures'
import { isRunnableHeldMessage, type IntoItsLedger, type WhereHeldWordsWait } from './deliveries'
import { providerAuthPolicies } from '../../providers/index'
import { sessionSignInKey, ItsSignInMovedOn } from './sign-ins'
import { onItsWayOut, type SessionSlot } from './session-slot'
import { ITS_REOPEN_ON_THE_NEW_LOGIN_FAILED } from './wakes-and-restarts'
import { type Caller, aPersonIsAsking, type RuntimeEventSink } from '../conversation-caller'
import type { WhatAReopenWaitsFor, RefusedInputReference } from './reopens'
import { somethingRunning } from '../../../shared/agent-state'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { ReopenQueue } from '../reopen-queue'
import { TurnInProgress, type SessionRef } from '@brobot2/runtime'
import type { AppNotice } from '../../../shared/app-notice'
import type { FactsAQueueCarries } from '../message-records'
import type { MailboxKind, ReopenedEvent } from '../../../shared/conversation-events'
import type { ResumedSession } from '../../../shared/runtime-ipc'
import type { QueuedMessage } from '../queued-message'
import type { LaunchRegistry } from '../launch-registry'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { SessionStore } from '../../db/session-store'

/** What SignInReopens reaches in RuntimeHost, each read only when called. */
interface SignInReopensHost {
  slots(): ReadonlyMap<string, SessionSlot>
  launches(): LaunchRegistry
  aReopenIsBeingDecidedFor(): Map<string, number>
  reopenedOnAReplacedCopy(): Set<string>
  renewedForItsReopen(): Set<string>
  rejectedMachineLogins(): Map<string, object>
  homeCopyBarriers(): Map<string, { ready: Promise<boolean>; release(replaced: boolean): void }>
  heldAtAStop(): Map<string, QueuedMessage[]>
  now(): number
  keptStopped(sessionId: string): boolean
  aKeyIsSaved(provider: Provider, connection?: ProviderConnection): boolean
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
  theCopyHeldNow(session: HostedSession): unknown | null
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
  replaceARefusedCopy(
    provider: Provider,
    profileId: string,
    refused: 'at a start' | 'in a turn',
    copy: unknown,
    stillWanted: () => boolean,
    connection?: ProviderConnection,
  ): Promise<boolean>
  refusedLoginOfSession(session: HostedSession): string | null
  reconcileWork(holders?: ReadonlySet<string>): void
  queueANewerHomeCopy(
    provider: Provider,
    profileId: string,
    stillWanted?: () => boolean,
    connection?: ProviderConnection,
  ): boolean
  publishStateIfChanged(session: HostedSession): void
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
  copyHomeWhenIdle(provider: Provider, key: string): Promise<void>
  carryOnAfterARepair(
    sessionId: string,
    decided: RefusedInputReference,
    continuation?: { readonly text: string; readonly ref: SessionRef },
  ): Promise<void>
  aReopenIsDecided(sessionId: string): void
}

type SignInReopensDeps = {
  readonly store: Pick<SessionStore, 'findLive' | 'reconciliationDrivenByTurn' | 'theNewestTurn'>
} & Pick<RuntimeHostDeps, 'loginRenewal'>

/** Reopening a conversation on a renewed sign-in: the reopen itself, the words it carries, and what it waits for. */
export class SignInReopens {
  constructor(
    private readonly readDeps: () => SignInReopensDeps,
    private readonly host: SignInReopensHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): SignInReopensDeps {
    return this.readDeps()
  }

  async doReopenOnARenewedSignIn(session: HostedSession): Promise<void> {
    if (session.diedOnAStaleSignIn !== true) return
    // Its reopen was being decided when it was queued. Nobody is deciding one now: its
    // conversation was deleted while this waited its turn, and there is nothing to reopen.
    if (!this.host.aReopenIsBeingDecidedFor().has(session.id)) return
    /** ⚑ Whether words were held for its reopen. */
    let recovery: WorkRecoveryEvent | null = null
    try {
      const turn = this.deps.store.theNewestTurn(session.id)
      if (turn !== null) {
        recovery = {
          type: 'work_recovery',
          turn,
          since: this.host.aReopenIsBeingDecidedFor().get(session.id)!,
          pieces: this.deps.store.reconciliationDrivenByTurn(session.id, turn),
          phase: 'pending',
        }
        this.host.writeIntoItsLedger(session.id, recovery)
      }
    } catch (error) {
      console.warn(`runtime host could not record its sign-in recovery: ${errorMessage(error)}`)
    }
    let held = false
    const carried = this.host.heldAtAStop().get(session.id)?.some(isRunnableHeldMessage) === true
    let attempted = false
    let waitsForThePerson = false
    try {
      // ⚠️ The id is refused as *not confirmed stopped* until the old launch is released.
      if (this.host.launches().closed || this.host.keptStopped(session.id)) return
      if (session.copyToReplaceAfterExit !== undefined) {
        const { refused, replacement } = session.copyToReplaceAfterExit
        delete session.copyToReplaceAfterExit
        const stillWanted = () =>
          !this.host.launches().closed &&
          !this.host.keptStopped(session.id) &&
          !this.host.slots().has(session.id) &&
          this.host.aReopenIsBeingDecidedFor().has(session.id)
        if (!stillWanted()) return
        let ready = replacement
        if (ready === undefined) {
          if (
            !providerAuthPolicies[session.provider].copy.same(
              refused,
              this.host.theCopyHeldNow(session),
            )
          )
            return
          if (
            this.host.queueANewerHomeCopy(
              session.provider,
              session.profileId,
              stillWanted,
              session.connection,
            )
          )
            ready = this.host.homeCopyBarriers().get(sessionSignInKey(session))?.ready
        }
        if (ready !== undefined) {
          void this.host.copyHomeWhenIdle(session.provider, sessionSignInKey(session))
          if (
            !(await ready) ||
            !stillWanted() ||
            this.host.aKeyIsSaved(session.provider, session.connection)
          )
            return
        } else if (
          !(await this.host.replaceARefusedCopy(
            session.provider,
            session.profileId,
            'in a turn',
            refused,
            stillWanted,
            session.connection,
          ))
        )
          return
        if ((await session.handle.checkSignIn?.()) === true) {
          waitsForThePerson = true
          session.itsSignInMovedOn = true
          this.host.publishStateIfChanged(session)
          this.host.aSignInChanged(
            session.provider,
            session.lifeSince,
            session.handle.signInTag?.() ?? null,
            session.id,
          )
          return
        }
        session.itsCopyWasReplaced = true
      }
      // A refused copy can wait on its own home while other conversations reopen.
      await this.host.signInReopens().run(async () => {
        if (
          this.host.launches().closed ||
          this.host.keptStopped(session.id) ||
          !this.host.aReopenIsBeingDecidedFor().has(session.id)
        )
          return
        // A rejection can precede local expiry; an already replaced token needs no helper run.
        const renewal = this.deps.loginRenewal?.(session.provider)
        const rejected = session.renewItsRejectedLogin === true
        const movedBeforeRenewal = rejected && (await session.handle.checkSignIn?.()) === true
        const renew = rejected ? renewal?.renewRejected : renewal?.renew
        const renewed =
          !movedBeforeRenewal &&
          renewal !== undefined &&
          renew !== undefined &&
          !this.host.aKeyIsSaved(session.provider, session.connection) &&
          (await this.host.withProviderLaunch(renewal.launchLabel, renew)) === 'renewed'
        if (
          this.host.launches().closed ||
          this.host.keptStopped(session.id) ||
          !this.host.aReopenIsBeingDecidedFor().has(session.id) ||
          (rejected && this.host.aKeyIsSaved(session.provider, session.connection))
        )
          return
        // ⚑ A copy replaced by a fresh one of the same account: the account's limits still apply.
        if (session.itsCopyWasReplaced !== true) {
          if ((await session.handle.checkSignIn?.()) !== true) return
          const refusedLogin = this.host.refusedLoginOfSession(session)
          if (
            rejected &&
            refusedLogin !== null &&
            this.host.rejectedMachineLogins().get(refusedLogin) === session.rejectedLoginToRenew
          ) {
            this.host.forgetARefusedLogin(refusedLogin, session.provider)
          }
          // ⚑ The machine's login moved: the limits the login before reached stop applying.
          this.host.aSignInChanged(
            session.provider,
            session.lifeSince,
            session.handle.signInTag?.() ?? null,
            session.id,
          )
        }
        // Deleted while its login was renewed or read: nothing is left to hold words for or reopen.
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
        // ⚑ **A start that came first is the reopen** — a start reads the current sign-in — and it
        // carries what was held.
        if (this.host.slots().has(session.id)) return
        // An archived conversation keeps what was held for its next start.
        if (this.host.keptStopped(session.id)) return
        // A repaired copy can carry its refused words on. An account change can carry only an
        // accepted give on; the thread retains its input. A carried-on turn is never retried.
        const continuationText = rejected ? renewal?.rejectedTurnContinuation : undefined
        const failedRef = session.handle.ref
        const recordedRef = this.deps.store.findLive(session.id)?.ref
        const sameFailedThread =
          failedRef !== null &&
          recordedRef?.provider === failedRef.provider &&
          recordedRef.sessionId === failedRef.sessionId &&
          recordedRef.cwd === failedRef.cwd &&
          recordedRef.rotation === failedRef.rotation
        const carryOn =
          (!rejected || (continuationText !== undefined && sameFailedThread)) &&
          session.itCarriedOnAfterARepair !== true &&
          wasFor?.words === true &&
          (session.itsCopyWasReplaced === true ||
            rejected ||
            (providerAuthPolicies[session.provider].copy.carriesAcceptedAfterAccountChange &&
              session.itsSignInMovedOn === true))
            ? this.host.whatACarryOnWouldAnswer(
                session,
                !rejected && session.itsCopyWasReplaced !== true,
              )
            : null
        const watching = session.sink.alive && session.sink.aPersonIsBehindIt ? session.sink : null
        // ⚑ Only this reopen says the login was renewed for it.
        if (renewed) this.host.renewedForItsReopen().add(session.id)
        if (session.itsCopyWasReplaced === true) this.host.reopenedOnAReplacedCopy().add(session.id)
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
          this.host.reopenedOnAReplacedCopy().delete(session.id)
        }
        // ⚑ Before its givers are told where its work stands, below: a piece this turn drives again
        // is not stalled, so they hear nothing.
        if (carryOn !== null)
          await this.host.carryOnAfterARepair(
            session.id,
            carryOn,
            continuationText !== undefined && failedRef !== null
              ? { text: continuationText, ref: failedRef }
              : undefined,
          )
      })
    } catch (error) {
      // ⚑ Another door's start took the reservation first: it carries what was held.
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
        !waitsForThePerson &&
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
      // ⚑ **F076 — words held for a reopen no start carries go**: a later start must not read
      // about a turn it never ran. ⛔ Never from under a life that runs: they are its own now; nor
      // from an archived conversation, which keeps them for its next start.
      if (held && !this.host.slots().has(session.id) && !this.host.keptStopped(session.id)) {
        this.host.letGoOfItsMissedJobs(
          session.id,
          ITS_REOPEN_ON_THE_NEW_LOGIN_FAILED,
          'a-turn-a-refused-login-stopped',
        )
      }
      // ⚑ …and its givers are asked again — once a start under way has arrived, so a reopen
      // still starting is never read as none.
      const decided = (): void => {
        if (recovery !== null) {
          try {
            this.host.writeIntoItsLedger(session.id, {
              ...recovery,
              phase: this.host.runsNow(session.id) ? 'sent' : attempted ? 'failed' : 'declined',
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

  /**
   * ⚑ **Words a reopen on the current sign-in carries** — a refusal by {@link assertSignInCurrent}:
   * an agent's words, this app's, and a person's own, which are the one press a reopen after a
   * change of sign-in asks of them. ⛔ A person's are refused, with the bar and its Reopen, only where
   * this app's reopen has not helped ({@link itsReopenDidNotHelp}): words it took then would wait for
   * a reopen it will not make.
   */
  aReopenCarriesIt(error: unknown, by: Caller, session: HostedSession): boolean {
    if (error instanceof TurnInProgress && session.nextConnectionPick() !== undefined) return true
    if (!(error instanceof ItsSignInMovedOn)) return false
    return !aPersonIsAsking(by) || !this.host.itsReopenDidNotHelp(session)
  }

  /**
   * 🔴 **What a reopen of this conversation would lose right now, or `null` — nothing** — the state
   * a person's Reopen waits for (`reopeningHeldBy` in `renderer/src/lib/reopening.ts`: no turn, and
   * no card waiting on a person), and two of the costs `REOPEN_COSTS` lists that the button pays and
   * this app will not pay for anybody:
   *
   *  - **a turn, or one on its way** — running, a flush or a handover under way, a person's
   *    interrupt-and-send holding the queue, or a brief being handed over;
   *  - **a card waiting on a person** (`waiting_permission`), which a reopen would settle;
   *  - **work running in the background**, which a reopen stops;
   *  - **planning, or asked for**, which a reopen ends (R99) — and the go-ahead with it. ⚑ Read as
   *    asked for: planning a person has left ends on the handle only at its next turn, and a reopen
   *    starts it not planning, so nothing of the plan is lost then.
   *
   * ⚑ What else the list names is paid, as the button pays it: *"allow for this session"* approvals
   * are forgotten, so the reopened conversation asks again. ⚠️ Its schedule is the button's too — a
   * resume restores what it scheduled, less what D-029 names (a `/loop` wake-up still ahead among it).
   */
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
    // ⚑ Planning before background work: when both hold it, the person's planning is what it waits
    // for, and an agent's interrupt waives only background work (RuntimeHost.reopenWhatItsBackgroundWorkHolds).
    if (session.handle.settings.planMode.requested && session.nextConnectionPick() === undefined)
      return 'its-planning'
    if (somethingRunning(session.background)) return 'its-background-work'
    return null
  }
}
