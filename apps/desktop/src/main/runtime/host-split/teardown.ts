import { type Provider, type ProviderConnection, providerDescriptor } from '@brobot2/shared'
import type { ProviderSignInResult, RuntimeChangeMessage } from '../../../shared/runtime-ipc'
import { pendingSignIn, SIGN_IN_TIMEOUT_MS, SIGN_IN_CANCEL_TIMEOUT_MS } from './sign-ins'
import type { ProviderSignIn } from '@brobot2/runtime/provider-module'
import { providerDefinitions, type AdmittedSignIn } from '../../providers'
import type { Launch, LaunchRegistry } from '../launch-registry'
import {
  withDeadline,
  type RuntimeEvent,
  type SessionHandle,
  RejectedSessionLaunch,
} from '@brobot2/runtime'
import { type Caller, THE_APP_ITSELF, aPersonIsAsking } from '../conversation-caller'
import { onItsWayOut, type SessionSlot } from './session-slot'
import type { HostedSession } from './hosted-session'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type { SessionEnding } from '../session-disclosures'
import type { admitInterrupt } from '../interrupt-rails'
import type { RuntimeHostDeps } from '../host-dependencies'

/** What Teardown reaches in RuntimeHost, each read only when called. */
interface TeardownHost {
  homeLaunches(): Map<Launch, { key: string; uncertain?: boolean }>
  launches(): LaunchRegistry
  signIns(): Map<string, { profileId: string; signIn: ProviderSignIn }>
  slots(): ReadonlyMap<string, SessionSlot>
  closeDrainTimeoutMs(): number
  quitRecorded(): boolean
  aPersonEndedItsWait(conversation: string): void
  forgetARefusedLogin(key: string | null, provider: Provider): boolean
  forgetModels(provider: Provider, connectionId?: string): void
  nonPersonStopRefusal(session: HostedSession, by: Caller): ReturnType<typeof admitInterrupt> | null
  refusedLoginOfProfile(provider: Provider, profileId: string): string | null
  runFinalize(session: HostedSession, ending: SessionEnding): Promise<void>
  deliver(session: HostedSession, event: RuntimeEvent): void
  stateMayHaveMoved(conversation: string): void
  theWorldMoved(what: RuntimeChangeMessage['what'], stopped?: string): void
  settledWithin(promise: Promise<unknown>, ms: number): Promise<boolean>
}

type TeardownDeps = Pick<RuntimeHostDeps, 'openExternal'>

/** The answer to a sign-in the person cancelled, before or after its program started. */
const canceledSignIn = (): ProviderSignInResult => ({
  success: false,
  detail: 'canceled',
  state: { state: 'unknown', reason: 'canceled' },
})

/** A conversation's end: a sign-in run and its cancel, the close, the provider stopped and awaited, and the single-flight finalizer's entry. */
export class Teardown {
  constructor(
    private readonly readDeps: () => TeardownDeps,
    private readonly host: TeardownHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): TeardownDeps {
    return this.readDeps()
  }

  /**
   * The sign-in itself, once admitted. Every started flow is cancelled here, whatever way this
   * method is left; that cancel is what lets its claims go.
   */
  async runSignIn(
    admitted: AdmittedSignIn,
    provider: Provider,
    profileId: string,
    key: string,
    connection: ProviderConnection,
  ): Promise<ProviderSignInResult> {
    const launch = this.host.launches().open(`${provider} sign-in`)
    this.host.signIns().set(key, {
      profileId,
      signIn: pendingSignIn(() => this.host.launches().cancel(launch)),
    })

    let signIn: ProviderSignIn
    try {
      signIn = await admitted.start(launch.signal, connection)
    } catch (error) {
      this.host.signIns().delete(key) // the reservation must not outlive a start that never happened
      // Nothing survived the start, so there is nothing for ownership to wait on — `finish` with no
      // termination is the registry's spelling of "this launch produced no process".
      this.host.launches().finish(launch)
      if (launch.signal.aborted) return canceledSignIn()
      throw error
    }
    if (launch.signal.aborted) {
      this.host.signIns().delete(key)
      this.host.forgetModels(provider, connection.id)
      await this.boundedCancel(signIn, launch)
      return canceledSignIn()
    }
    this.host.signIns().set(key, { profileId, signIn })
    try {
      void this.deps.openExternal?.(signIn.authUrl).catch(() => {})
      const outcome = await Promise.race([
        signIn.completed,
        this.signInDeadline(SIGN_IN_TIMEOUT_MS),
      ])
      // A sign-in that worked ends the refusal of the login its home now holds, and only that one.
      if (outcome.success) {
        this.host.forgetARefusedLogin(
          this.host.refusedLoginOfProfile(provider, profileId),
          provider,
        )
      }
      return {
        success: outcome.success,
        ...(outcome.error ? { detail: outcome.error } : {}),
        state: outcome.state,
        ...(outcome.success
          ? {
              presentation: {
                message: `Signed in to ${providerDescriptor(provider).displayName}.`,
              },
            }
          : {}),
      }
    } finally {
      this.host.signIns().delete(key)
      this.host.forgetModels(provider, connection.id)
      // Idempotent, reached on the timeout and throw paths too — and itself bounded, because the
      // thing being cancelled is exactly the app-server that may have stopped answering.
      await this.boundedCancel(signIn, launch)
    }
  }

  async cancelProviderSignIn(provider: Provider, profileId: string): Promise<void> {
    const held = this.host.signIns().get(providerDefinitions[provider].signInKey(profileId))
    if (!held || held.profileId !== profileId) return
    await this.boundedCancel(held.signIn)
  }

  async boundedCancel(signIn: ProviderSignIn, launch?: Launch): Promise<void> {
    await this.startCancel(signIn, launch).bounded
  }

  private startCancel(
    signIn: ProviderSignIn,
    launch?: Launch,
  ): { teardown: Promise<unknown>; bounded: Promise<void> } {
    const teardown = signIn.cancel()
    // The registry attaches its own handlers, but `withDeadline` may abandon this promise before
    // they do on the throw path — and an abandoned rejection is an unhandled one.
    teardown.catch(() => {})
    if (launch) this.host.launches().finish(launch, teardown)
    return {
      teardown,
      bounded: withDeadline(teardown, SIGN_IN_CANCEL_TIMEOUT_MS, 'sign-in cancel').then(
        () => {},
        () => {},
      ),
    }
  }

  logAuthDiagnostic(verb: string, provider: Provider, error: unknown): Record<never, never> {
    console.warn(
      `provider sign-in ${verb} failed for ${provider}:`,
      error instanceof Error ? error.message : String(error),
    )
    return {}
  }

  /** Resolve as a failed outcome after `ms` — the bound on a sign-in nobody finished. */
  private signInDeadline(ms: number): Promise<Awaited<ProviderSignIn['completed']>> {
    return new Promise((resolve) => {
      const timer = setTimeout(
        () =>
          resolve({
            success: false,
            error: 'the sign-in was not completed in time',
            state: { state: 'unknown', reason: 'the sign-in was not completed in time' },
          }),
        ms,
      )
      if (typeof timer.unref === 'function') timer.unref()
    })
  }

  close(sessionId: string, by: Caller, archiving: boolean): Promise<void> {
    const slot = this.host.slots().get(sessionId)
    if (!slot) {
      // Nothing runs, but the app may be about to start it again by itself.
      if (aPersonIsAsking(by)) this.host.aPersonEndedItsWait(sessionId)
      return Promise.resolve()
    }
    // An explicit Close can settle an approval too. App lifecycle cleanup uses its own caller.
    if (slot.session !== null && !onItsWayOut(slot) && by !== THE_APP_ITSELF) {
      const refusal = this.host.nonPersonStopRefusal(slot.session, by)
      if (refusal !== null) return Promise.reject(new Error(refusal.reason))
    }
    if (aPersonIsAsking(by)) this.host.aPersonEndedItsWait(sessionId)
    if (slot.session === null) {
      slot.phase = 'closing'
      this.host.stateMayHaveMoved(sessionId)
      this.host.theWorldMoved('conversations')
      this.host.launches().cancel(slot.launch)
      return this.awaitArrival(slot)
    }
    slot.phase = 'closing'
    this.host.stateMayHaveMoved(sessionId)
    this.host.theWorldMoved('conversations', sessionId)
    return (slot.session.closing ??= this.tearDown(
      slot.session,
      archiving || by !== THE_APP_ITSELF,
    ))
  }

  private async awaitArrival(slot: SessionSlot): Promise<void> {
    if (await this.host.settledWithin(slot.arrived, this.host.closeDrainTimeoutMs())) return
    console.warn(
      `runtime session ${slot.id}: its provider was still starting after ${this.host.closeDrainTimeoutMs()}ms — ` +
        'carrying on without it, so a provider process may still be starting. It will be stopped ' +
        'rather than registered whenever it arrives.',
    )
  }

  async settleTeardown(sessionId: string, untilGone = false): Promise<void> {
    const slot = this.host.slots().get(sessionId)
    if (slot === undefined) return
    // Closed before its provider ever arrived: the teardown is the arrival. A person's reopen waits
    // for that start to end, however slow (card 197); every other caller keeps `awaitArrival`'s
    // bound, which reports the case. `phase` is the only thing that can say so — there is no session
    // yet to hold a promise.
    if (slot.session === null) {
      if (!onItsWayOut(slot)) return
      if (untilGone) await slot.arrived
      else await this.awaitArrival(slot)
      return
    }
    const teardown = slot.session.closing ?? slot.session.finalizing
    if (teardown === null) return
    if (untilGone) {
      await teardown.then(
        () => undefined,
        () => undefined,
      )
      return
    }
    if (await this.host.settledWithin(teardown, this.host.closeDrainTimeoutMs() * 2)) return
    console.warn(
      `runtime session ${sessionId}: still closing after ${this.host.closeDrainTimeoutMs() * 2}ms — ` +
        'refusing the reopen rather than starting a second provider onto the same transcript',
    )
  }

  async settleTheLastLaunch(sessionId: string, untilGone: boolean): Promise<void> {
    if (this.host.launches().closed) return
    const slot = this.host.slots().get(sessionId)
    // A slot still here means its own teardown outlived `settleTeardown`'s bound: `reserve` says so.
    if (slot !== undefined && (untilGone || !onItsWayOut(slot))) return
    const released = this.host.launches().released(sessionId)
    if (released === null) return
    if (untilGone) {
      await released
      return
    }
    if (await this.host.settledWithin(released, this.host.closeDrainTimeoutMs() * 2)) return
    console.warn(
      `runtime session ${sessionId}: its provider has not confirmed it stopped after ` +
        `${this.host.closeDrainTimeoutMs() * 2}ms — refusing the reopen rather than starting a second ` +
        'provider onto the same transcript',
    )
  }

  private async tearDown(session: HostedSession, conversationClose: boolean): Promise<void> {
    const stopped = await this.stopProvider(session, conversationClose)
    const drained = await this.host.settledWithin(session.pump, this.host.closeDrainTimeoutMs())
    if (!drained) {
      console.warn(
        `runtime session ${session.id} did not drain within ${this.host.closeDrainTimeoutMs()}ms` +
          (stopped ? '' : ' — because the provider above it never stopped, not on its own account'),
      )
    }
    // Stopped while its server is out of reach, it sends no ending of its own; the window showing
    // it folds this one before it can take the stopped conversation's record.
    if (!this.host.quitRecorded() && session.liveness.current.state === 'disconnected')
      this.host.deliver(session, { type: 'status', state: 'ended' })
    await this.finalize(session, drained ? 'closed' : 'close-timeout')
  }

  stopProvider(session: HostedSession, conversationClose = false): Promise<boolean> {
    return (session.stopping ??= this.doStopProvider(session, conversationClose))
  }

  private async doStopProvider(
    session: HostedSession,
    conversationClose: boolean,
  ): Promise<boolean> {
    // An async wrapper, so an adapter that throws SYNCHRONOUSLY out of `close()` becomes a rejection
    // this can catch rather than an exception that escapes teardown entirely.
    const closing = (async () => {
      if (this.host.quitRecorded()) await session.handle.close('app-quit')
      // A sign-in refused mid-turn is asked again after the close, to decide its reopen.
      else if (session.diedOnAStaleSignIn === true)
        await session.handle.close('sign-in-asked-after')
      else if (conversationClose) await session.handle.close('conversation-close')
      else await session.handle.close()
    })().catch((error: unknown) => {
      const home = this.host.homeLaunches().get(session.launch)
      if (home !== undefined) home.uncertain = true
      console.warn(`runtime session ${session.id} failed to close: ${errorMessage(error)}`)
    })
    session.terminated = this.terminationOf(session.handle, closing, session.launch)
    if (await this.host.settledWithin(session.terminated, this.host.closeDrainTimeoutMs()))
      return true
    console.warn(
      `runtime session ${session.id}: the provider did not confirm it stopped within ` +
        `${this.host.closeDrainTimeoutMs()}ms — letting go of the handle anyway, so a provider process may ` +
        'still be running',
    )
    return false
  }

  terminationOf(handle: SessionHandle, teardown: Promise<void>, launch?: Launch): Promise<void> {
    const exit = handle.awaitProcessExit?.()
    // The registry attaches its own handlers, but only when `finish` runs — which for
    // `doStopProvider` is at the END of `runFinalize`, long after this. An adapter whose exit
    // promise rejected in between would be an unhandled rejection with nobody above it. Same reason
    // {@link boundedCancel} does this.
    exit?.catch(() => {
      const home = launch === undefined ? undefined : this.host.homeLaunches().get(launch)
      if (home !== undefined) home.uncertain = true
    })
    if (exit === undefined) return teardown
    return Promise.all([teardown, exit]).then(() => undefined)
  }

  rejectedConnectionTermination(error: unknown, launch: Launch): Promise<void> | undefined {
    if (!(error instanceof RejectedSessionLaunch)) return undefined
    return error.terminated.catch((cause: unknown) => {
      const home = this.host.homeLaunches().get(launch)
      if (home !== undefined) home.uncertain = true
      throw cause
    })
  }
  finalize(session: HostedSession, ending: SessionEnding): Promise<void> {
    this.host.stateMayHaveMoved(session.id)
    return (session.finalizing ??= this.host.runFinalize(session, ending))
  }
}
