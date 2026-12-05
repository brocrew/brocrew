<<<<<<< 22b090dd187313cabf0af2ca11f90b2d15a3ca12
import { type Provider, providerDescriptor } from '@brobot2/shared'
=======
import type { ProviderAuthOps } from '../../providers/auth-operations'
import { type Provider, type ProviderConnection, providerDescriptor } from '@brobot2/shared'
>>>>>>> 05db785730d7440443a8fa75df7fe8aca15feff8
import type { ResourceClaim } from '../held-resources'
import type { ProviderSignInResult, RuntimeChangeMessage } from '../../../shared/runtime-ipc'
import { pendingSignIn, SIGN_IN_TIMEOUT_MS, SIGN_IN_CANCEL_TIMEOUT_MS } from './sign-ins'
import type { ProviderSignIn } from '@brobot2/runtime/provider-module'
import { providerDefinitions, type ProviderAuthOps } from '../../providers'
import type { Launch, LaunchRegistry } from '../launch-registry'
import { withDeadline, type SessionHandle, RejectedSessionLaunch } from '@brobot2/runtime'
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
  refusedLoginOfProfile(
    provider: Provider,
    profileId: string,
    connection?: ProviderConnection,
  ): string | null
  runFinalize(session: HostedSession, ending: SessionEnding): Promise<void>
  stateMayHaveMoved(conversation: string): void
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  settledWithin(promise: Promise<unknown>, ms: number): Promise<boolean>
}

type TeardownDeps = Pick<RuntimeHostDeps, 'openExternal'>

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
   * The sign-in itself, once both reservations are held — split out so {@link signInProvider} can
   * release the credential home on every path this method can leave by, including the timeout and
   * the throw.
   */
  async runSignIn(
    ops: ProviderAuthOps,
    provider: Provider,
    profileId: string,
    key: string,
    port: ResourceClaim,
    credential: ResourceClaim,
    connection?: ProviderConnection,
  ): Promise<ProviderSignInResult> {
    // ⛔ **The same door as a session start, and a quit closes it** (202, from 191 H1) — see
    // {@link checkProviderAuth} for the window this shuts. It throws when admission is closed, so a
    // sign-in queued behind a quit never reaches the spawn below.
    const launch = this.host.launches().open(`${provider} sign-in`)
    // ⛔ **The reservation owns the child from before there is one** (185). See {@link pendingSignIn}.
    this.host.signIns().set(key, {
      profileId,
      signIn: pendingSignIn(() => this.host.launches().cancel(launch)),
    })

    let signIn: ProviderSignIn
    try {
      signIn = await (connection === undefined
        ? ops.signIn(provider, profileId, launch.signal)
        : ops.signIn(provider, profileId, launch.signal, connection))
    } catch (error) {
      this.host.signIns().delete(key) // the reservation must not outlive a start that never happened
      // Nothing survived the start, so there is nothing for ownership to wait on — `finish` with no
      // termination is the registry's spelling of "this launch produced no process".
      this.host.launches().finish(launch)
      throw error
    }
    // ⚠️ **The one window `cancelWith` cannot cover, closed here.** `CodexLogin.start` releases its
    // abort listener as it returns — it must, or whoever holds the controller could kill a live
    // sign-in — so a Cancel that landed between that release and this line would reach nothing at
    // all. This is the first statement that can see it, and it answers the same way the abort would
    // have: tear the app-server down and report the sign-in as cancelled.
    if (launch.signal.aborted) {
      this.host.signIns().delete(key)
      this.host.forgetModels(provider, connection?.id)
      // ⛔ **Both claims outlive this method** (293 §2). There is an app-server here and it is being
      // torn down; the port is not free and the home may still receive an `auth.json` until that
      // teardown really settles.
      await this.cancelAndRelease(signIn, launch, port, credential)
      return { success: false, detail: 'canceled', state: { state: 'unknown', reason: 'canceled' } }
    }
    this.host.signIns().set(key, { profileId, signIn })
    try {
      // The URL is opened by the MAIN process (095's rule: the renderer never decides what opens).
      // ⚠️ **Not awaited into the race** — `shell.openExternal` shells out to the OS handler and can
      // sit there (no default browser, a blocked chooser dialog), which used to strand this whole
      // method before the deadline below was even armed. A failure to open is also not a failure to
      // sign in: the flow is live and the URL could still be pasted, so it is fired and forgotten.
      void this.deps.openExternal?.(signIn.authUrl).catch(() => {})
      const outcome = await Promise.race([
        signIn.completed,
        this.signInDeadline(SIGN_IN_TIMEOUT_MS),
      ])
      // A sign-in that worked ends the refusal of the login its home now holds, and only that one.
      if (outcome.success) {
        this.host.forgetARefusedLogin(
          this.host.refusedLoginOfProfile(provider, profileId, connection),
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
      // ⛔ **A settled sign-in is the one moment a catalogue can genuinely change under a running
      // app** (257 §2), so this is where the memoized menu for that home is dropped. Unconditionally,
      // not only on success: from out here we cannot tell whether a credential landed — a flow can
      // fail after writing one, and the timeout path has no outcome at all — and the cost of being
      // wrong is one short-lived child on the NEXT ask, against a menu that silently describes
      // somebody else's account. Nothing re-probes on its own; see {@link providerModels}.
      this.host.forgetModels(provider, connection?.id)
      // Idempotent, reached on the timeout and throw paths too — and itself bounded, because the
      // thing being cancelled is exactly the app-server that may have stopped answering.
      // 🔴 **THIS is 289 rank 4's first interleaving** (293 §2). Both claims used to be dropped
      // here — the port immediately above this line, the credential home in the caller's `finally`
      // three lines later — and both of those are BEFORE the app-server has gone. The arithmetic is
      // `boundedCancel`'s own: the cancel may spend two seconds on the provider's ack and `close()`
      // is 2 s + 2 s + 2 s after that, so the child is not due to be dead until about t+8 s while
      // the caller stops waiting at t+3 s. Between those two moments a second sign-in could take
      // port 1455 and a re-copy could write the same `auth.json` the dying flow is about to.
      // ⚑ **The un-deadlined promise, deliberately** — the one `LaunchRegistry.finish` already
      // holds, for the same reason it holds it: *"a bounded caller may stop waiting while ownership
      // does not"*.
      await this.cancelAndRelease(signIn, launch, port, credential)
    }
  }

  /** Cancel a sign-in's app-server and let both claims go only once that child is really gone. */
  private async cancelAndRelease(
    signIn: ProviderSignIn,
    launch: Launch,
    port: ResourceClaim,
    credential: ResourceClaim,
  ): Promise<void> {
    const { teardown, bounded } = this.startCancel(signIn, launch)
    port.release(teardown)
    credential.release(teardown)
    await bounded
  }

  /**
   * Withdraw an in-flight sign-in. A no-op when there is none, so the button is always safe.
   *
   * ⛔ **A reservation is no longer skipped** (185). `signIn === PENDING_SIGN_IN` used to return
   * early, on the reading that a sign-in which had not finished starting had nothing to withdraw —
   * and that window is precisely the one holding a detached app-server nobody else can reach. It is
   * also the longest one: a wedged provider never leaves it.
   */
  async cancelProviderSignIn(provider: Provider, profileId: string): Promise<void> {
    const held = this.host.signIns().get(providerDefinitions[provider].signInKey(profileId))
    // ⛔ **Only the profile that OWNS the gesture may withdraw it** (257 §1). Codex's reservation is
    // now provider-wide, so this lookup can hand back somebody else's sign-in — and a Cancel pressed
    // on profile B's row must not tear down the browser flow A is standing in the middle of. B has
    // nothing in flight, and "no-op when there is none" is exactly the right answer for B.
    if (!held || held.profileId !== profileId) return
    await this.boundedCancel(held.signIn)
  }

  /**
   * Cancel a sign-in without ever waiting on it forever.
   *
   * `CodexLogin.cancel` sends `account/login/cancel` and awaits the reply, and the transport settles
   * a request only on a response or on the child exiting — so a wedged-but-alive app-server would
   * hang the caller. The deadline lets the caller move on; the process is still reaped, because the
   * transport's own `close()` is a bounded SIGTERM→SIGKILL of the whole group.
   *
   * ⛔ **The deadline used to be the whole of the app's memory of that process, and the arithmetic
   * did not work** (202, from 191 H2). `CodexLogin.cancel` may spend two seconds awaiting the
   * provider's ack before it disposes anything, and `close()` is then 2 s of grace + 2 s to SIGTERM
   * + 2 s to SIGKILL — so the child is not due to be gone until about t+8 s, while this bound
   * expired at t+3 s and nothing anywhere held the remainder. Quit then drained its imports, closed
   * the database and exited.
   *
   * ⚑ **So the teardown promise is created ONCE and used twice**: registered un-deadlined as the
   * launch's `terminated`, and awaited under the bound by the caller. That is exactly the split
   * `LaunchRegistry.finish` exists for — *"a bounded caller may stop waiting while ownership does
   * not"* — and it makes `closeAll`'s drain wait on the process instead of on a number.
   */
  async boundedCancel(signIn: ProviderSignIn, launch?: Launch): Promise<void> {
    await this.startCancel(signIn, launch).bounded
  }

  /**
   * Begin the cancel and hand back **both** promises (293 §2).
   *
   * ⛔ **The split already existed and only one half of it was reachable.** `LaunchRegistry.finish`
   * has taken the un-deadlined teardown since 202 — *"a bounded caller may stop waiting while
   * ownership does not"* — and {@link boundedCancel} then returned only the bounded wait, so a
   * caller that needed to know when the child was REALLY gone had nothing to await. That is what let
   * the OAuth-port and credential-home claims be released on a three-second bound while the
   * app-server had five seconds left to live.
   */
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

  /**
   * Put a provider's raw diagnostic where diagnostics go, and keep it out of what a person reads.
   *
   * 085's rule, applied to a path where the text is more dangerous than usual: a rejected
   * `CodexTransport.request` carries up to 500 bytes of the child's **stderr**, and the child in
   * question is the one holding a credential. The user gets our sentence; the log gets theirs.
   */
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

  /**
   * Stop a session's provider and wait for its stream to drain, so the caller knows
   * the terminal `session:'ended'` has been delivered — ⚑ a stop ends nothing (D-017):
   * its next message starts it again. Tolerant by design: closing a session whose provider
   * already stopped (or never ran) is a no-op, because a person's reopen closes first (the
   * window's `closeAndReopen`), and the conversation it names may have stopped since the window
   * drew it — on its own, or by the app's own idle stop (D-018).
   *
   * **Single-flight.** Teardown has several legitimate triggers that can fire in the
   * same tick — a person's reopen (a renewed sign-in, or a grant this app now holds), a cancelled
   * launch ({@link cancelLaunch}), a start's undo ({@link undoAStartNoMessageReached}), the app's
   * own idle stop ({@link stopItIfStillIdle}), the window going away, and the app quitting — and
   * the `SessionHandle` contract does not promise that a second `close()` is safe.
   * Every caller therefore joins one teardown. Not `async`: an async wrapper would
   * hand each caller a fresh promise and defeat the barrier.
   *
   * Look up the slot directly so a close can also join a launch that is still starting.
   */
  close(sessionId: string, by: Caller): Promise<void> {
    const slot = this.host.slots().get(sessionId)
    // ⚠️ The tolerant no-op for an id nothing is running: there is nothing to stop.
    if (!slot) return Promise.resolve()
    // An explicit Close can settle an approval too. App lifecycle cleanup uses its own caller.
    if (slot.session !== null && !onItsWayOut(slot) && by !== THE_APP_ITSELF) {
      const refusal = this.host.nonPersonStopRefusal(slot.session, by)
      if (refusal !== null) return Promise.reject(new Error(refusal.reason))
    }
    // ⚑ A person closing it ends a cut turn's wait for its limit's reset: they stopped it.
    if (aPersonIsAsking(by)) this.host.aPersonEndedItsWait(sessionId)
    if (slot.session === null) {
      // **Still starting** (062). Mark the slot, so the handle is stopped and handed back the
      // moment it arrives, and then wait for that to happen — resolving now would tell the quit
      // that a provider it has never seen is down. This is the interval that used to be invisible.
      slot.phase = 'closing'
      // ⚑ **D-019 · on its way out, so not *active*.**
      this.host.stateMayHaveMoved(sessionId)
      // 🔴 **534 · a closing slot reads `not-running`, so the answer has already moved** — see
      // {@link runningStateOf}, whose second clause is this phase. ⚑ The teardown below can take
      // seconds, and a person watching the rail should not have to wait them out to learn that a
      // conversation is on its way out.
      this.host.theWorldMoved('conversations')
      // ⚠️ **And now it is actionable** (070, from 068 finding 2). Marking the slot only worked for
      // a launch that eventually ARRIVES: it says what to do with the handle, and a handshake that
      // never answers never produces one. The cancel goes to the adapter instead of the promise, so
      // a partially built provider is torn down where it is — which is also what makes the bounded
      // wait below honest rather than a shrug, because there is now something on the other end of it.
      this.host.launches().cancel(slot.launch)
      return this.awaitArrival(slot)
    }
    slot.phase = 'closing'
    // ⚑ **D-019 · on its way out** — the other branch's mark, on the other branch.
    this.host.stateMayHaveMoved(sessionId)
    // 🔴 **534 · the other branch's announcement, on the other branch** — see the note above.
    this.host.theWorldMoved('conversations')
    return (slot.session.closing ??= this.tearDown(slot.session))
  }

  /**
   * Wait for a provider that is still starting to arrive and be handed back — **bounded**.
   *
   * ⚠️ The bound is what stops this task trading one failure for another. Waiting on `arrived`
   * unbounded would mean a provider whose spawn never settles holds the quit open forever, and a
   * quit that never completes is worse for the user than the orphan it is trying to avoid.
   *
   * **Only the WAITING is bounded; the ownership is not.** The slot stays marked `closing` after
   * the bound expires, so a handle that turns up minutes later is still stopped and handed back
   * rather than registered — see {@link whyNotOurs}. What the timeout costs is the guarantee that
   * the provider is down BY THE TIME the quit finishes, which is the same thing
   * {@link doStopProvider} already bounds and says out loud for a live session.
   */
  private async awaitArrival(slot: SessionSlot): Promise<void> {
    if (await this.host.settledWithin(slot.arrived, this.host.closeDrainTimeoutMs())) return
    console.warn(
      `runtime session ${slot.id}: its provider was still starting after ${this.host.closeDrainTimeoutMs()}ms — ` +
        'carrying on without it, so a provider process may still be starting. It will be stopped ' +
        'rather than registered whenever it arrives.',
    )
  }

  /**
   * **Let a conversation finish closing before reopening it, instead of refusing it** (075, from
   * 072 §5.3).
   *
   * The window is not a race between two users — it is one user, doing the only thing the app
   * offers them. `stopProvider` is the first step of {@link runFinalize}, and it is what emits the
   * terminal event; the renderer moves the record to `ended` on that event, which drops it from the
   * open list and puts it in the Reopen list *"rebuilt from its ledger"* (`session-store.ts`). So
   * the conversation is offered for reopening while the drain and `store.terminate` are still
   * running under this slot. Clicking it was answered with *"session
   * is already open"*, about a conversation the same app had just said was closed.
   *
   * ⚠️ **Waiting, not skipping.** The reservation is what stops two providers reaching one
   * transcript, so the answer cannot be to reopen past a live teardown; it is to let that teardown
   * be over first. Nothing here weakens {@link reserve}, which stays synchronous and is still the
   * only gate — this just stops asking it a question whose answer was about to change.
   *
   * **A person's reopen (`untilGone`) waits for the teardown, or for a start closed before it
   * arrived, however long it takes** (card 197;
   * the same rule as {@link settleTheLastLaunch}'s exit receipt, b017c21e). The teardown always
   * ends: its stop and its drain are each bounded, and its finalize waits on the provider's own
   * exits, which a slow PC can take longer than any fixed bound to report. **Every other caller
   * stays bounded**, for {@link awaitArrival}'s reason and with {@link tearDown}'s own stated worst
   * case: past the bound the slot is still there and `reserve` refuses — saying *"still closing"*.
   *
   * A slot with nothing being torn down is left completely alone, so an ordinary reopen pays one
   * map lookup and two null checks.
   */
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
    // ⚠️ **The question is "is a teardown running", NOT "is the phase closing"** — they are not the
    // same, and the difference is a second door onto the same defect. `phase` becomes `closing` only
    // in `close()`; a session whose provider stream ends on its own reaches `finalize()` from the
    // pump's `finally` and never touches `phase` at all. That session emits the same terminal event,
    // the renderer drops it from the open list on the same rule, and it offers the same Reopen — so
    // keying this on `phase` would have waited for the conversations a user closed and refused the
    // ones that ended by themselves, which is the case a dying provider produces.
    //
    // `closing` is the Close button's teardown, `finalizing` is the other door, and both end with
    // `slots.delete`. Both null means nothing is being torn down and there is nothing to wait for.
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

  /**
   * A finalized session lets go of its slot when its teardown stops waiting, and of its launch only
   * when its provider is confirmed gone: a provider that ends a few seconds later (on Windows the
   * Claude SDK kills a wedged CLI 7 s after the close) left a message delivered in between refused.
   * A person's reopen waits for that confirmation however long it takes: a slow PC can need longer
   * than any fixed bound, and the provider is only dead when it has exited. A delivery about to
   * start the conversation waits twice the drain bound and then keeps its words for the wake that
   * follows the exit, so a helper's reply is never held up by a parent still exiting. A quit that
   * has begun skips both, and `reserve` refuses then.
   */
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

  private async tearDown(session: HostedSession): Promise<void> {
    const stopped = await this.stopProvider(session)
    const drained = await this.host.settledWithin(session.pump, this.host.closeDrainTimeoutMs())
    if (!drained) {
      // The adapter's teardown contract says the stream ends on close; if one ever doesn't, stop
      // waiting — but finalize anyway, which is the difference 051 makes. This path used to delete
      // the map entry and nothing else: no durable terminal state, no turn closed, and the liveness
      // timer still armed on a session nobody would ever look at again.
      //
      // ONE cause, one diagnosis. A provider that did not stop goes on feeding its queue, so the
      // drain times out too — and two independent-looking warnings would send whoever reads them
      // hunting for two problems. This one names the first as the cause when it happened.
      console.warn(
        `runtime session ${session.id} did not drain within ${this.host.closeDrainTimeoutMs()}ms` +
          (stopped ? '' : ' — because the provider above it never stopped, not on its own account'),
      )
    }
    await this.finalize(session, drained ? 'closed' : 'close-timeout')
  }

  /**
   * Stop the provider — once, whoever asks, and bounded.
   *
   * **Single-flight here rather than trusting the adapter.** Both real adapters memoize their own
   * `close()`, and both are right to; but this host's rule is that the provider is stopped exactly
   * once before its handle is let go, and a rule that depends on every present and future adapter
   * having independently implemented it is not a rule the host is enforcing.
   *
   * **Bounded**, because the alternative is worse than it looks. `close()` was awaited unbounded
   * here, and this is the call quit waits on: one adapter whose teardown never settles would hang
   * `closeAll()`, which `before-quit` blocks the whole application on. So we wait
   * `closeDrainTimeoutMs` and then carry on — and SAY SO, because carrying on means we are about to
   * let go of a provider we could not confirm we stopped, which is the exact condition this task
   * exists to stop happening silently.
   *
   * ⚠️ **This bounds the stop, not the teardown.** `tearDown` waits `closeDrainTimeoutMs` here and
   * then the same again on the drain, so the worst case for one wedged session is **2 ×
   * `closeDrainTimeoutMs`**. It is not per-session cumulative: `closeAll()` runs every session
   * through `Promise.all`, so the app-wide worst case is 2× as well, not 2×N.
   *
   * ⚠️ **`closeAll()` adds a wait of its own** (070) — for every launch's confirmed termination,
   * including the model probes that have no session at all — and it is deliberately given the SAME
   * 2× budget and run BESIDE the session teardowns rather than after them. Sequentially it would
   * have made the worst case 3×, and for a wedged session it would have been the same
   * `handle.close()` promise waited on twice. Overlapped, the app-wide worst case is unchanged.
   *
   * Resolves to whether the provider actually stopped in time, so the drain warning after it can say
   * which of the two it is — one wedged provider produces both, and they are not two problems.
   */
  stopProvider(session: HostedSession): Promise<boolean> {
    return (session.stopping ??= this.doStopProvider(session))
  }

  private async doStopProvider(session: HostedSession): Promise<boolean> {
    // An async wrapper, so an adapter that throws SYNCHRONOUSLY out of `close()` becomes a rejection
    // this can catch rather than an exception that escapes teardown entirely.
    const closing = (async () => {
      if (this.host.quitRecorded()) await session.handle.close('app-quit')
      else await session.handle.close()
    })().catch((error: unknown) => {
      const home = this.host.homeLaunches().get(session.launch)
      if (home !== undefined) home.uncertain = true
      console.warn(`runtime session ${session.id} failed to close: ${errorMessage(error)}`)
    })
    // Kept UNBOUNDED and separately from the answer below (070). The boolean is how long we were
    // willing to wait; this is whether it happened, and the finalizer needs both — one to carry on
    // with, one to hold the id against. Assigned before the first await, so it is never missing.
    //
    // ⛔ **Since 233 it is the FACT and not our own teardown** — see {@link terminationOf}, which is
    // the one place that rule lives.
    session.terminated = this.terminationOf(session.handle, closing, session.launch)
    // ⛔ **The bound is now measured against that**, and the single substitution is what makes the
    // consumers downstream honest: `closeAll()`'s warning becomes reachable because the registry is
    // still holding the launch when it looks.
    //
    // ⚠️ **It does NOT move the turn's ending to `unknown` for a wedged Claude, and an earlier
    // version of this comment claimed it did** (found by this dispatch's own adversarial pass).
    // `store.terminate` applies that ending only to a turn still OPEN when it runs, and every
    // adapter terminalises its own turn inside `close()` FIRST — Claude calls `machine.forceEnd()`
    // and only then awaits `detachQueryAwaitingExit()`. So a `close()` that RESOLVES has already
    // written `interrupted`, which is honest: it really did interrupt the turn. 222's `unknown`
    // stays reachable exactly where it was, on a close that never resolves.
    //
    // ⚠️ It costs an ordinary quit nothing. On the healthy path the child is already gone when
    // `close()` returns — the adapter awaits the SDK's own exit receipt — and 233's probe measured
    // the difference at **0 ms** against a real CLI.
    if (await this.host.settledWithin(session.terminated, this.host.closeDrainTimeoutMs()))
      return true
    console.warn(
      `runtime session ${session.id}: the provider did not confirm it stopped within ` +
        `${this.host.closeDrainTimeoutMs()}ms — letting go of the handle anyway, so a provider process may ` +
        'still be running',
    )
    return false
  }

  /**
   * ⛔ **What a launch is owned against once we stop waiting for it** (233, from 229 H1).
   *
   * One function because there are three places that give a launch back while holding a handle —
   * {@link doStopProvider}, {@link handBack} and {@link giveUpOnLaunch} — and the first version of
   * this dispatch changed only the first. The other two went on registering the bounded teardown,
   * so `handBack`'s own comment (*"the id stays refused for exactly as long as we do not know"*) was
   * false for Claude on the one path a user reaches by pressing Close during a start and Reopen
   * straight after. A rule that has to be remembered at three call sites is a rule that will be
   * wrong at one of them; this is the rule.
   *
   * ⚠️ **`Promise.all`, not the exit alone**, per {@link Launch.settled}'s *"this launch is over AND
   * everything it created is confirmed down"* — the teardown is the first half of that sentence.
   *
   * ⚠️ **No fact ⇒ the teardown alone**, which is exactly the pre-233 promise and exactly as weak as
   * it was. Upgrading an adapter that cannot say anything would be inventing evidence, which is the
   * defect this exists to remove.
   */
  terminationOf(handle: SessionHandle, teardown: Promise<void>, launch?: Launch): Promise<void> {
    // ⚠️ **Asked ONCE.** The contract says the method is idempotent, but calling it twice and
    // keeping one result would make "the fact" depend on which call the registry got.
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
  /**
   * Stop the provider and its orphaned commands before recording the terminal state,
   * archiving, stopping liveness and unregistering. Retain the launch until termination is proven.
   * Every ending shares this single-flight finalizer; the first ending wins.
   *
   * A cooperative close normally ends the stream first, so its pump finalizes as `stream-ended`
   * while teardown still awaits the drain. A close timeout instead reaches `close-timeout` first.
   * Each cleanup step must finish independently so one failure cannot skip unregistering.
   */
  finalize(session: HostedSession, ending: SessionEnding): Promise<void> {
    // ⚑ **D-019 · on its way out** — the mark a stream that ended by itself, or failed, gets
    // before its slot goes; a close marked at its own door.
    this.host.stateMayHaveMoved(session.id)
    return (session.finalizing ??= this.host.runFinalize(session, ending))
  }
}
