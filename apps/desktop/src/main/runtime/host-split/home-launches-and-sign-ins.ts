import {
  compatibilityConnectionId,
  type Provider,
  type ProviderConnection,
  providerDescriptor,
} from '@brobot2/shared'
import { ProviderConnectionUnavailable } from '../../connections/records'
import type { Launch, LaunchRegistry } from '../launch-registry'
import { profileSignInKey, sessionSignInKey, credentialHomeKey, oauthPortKey } from './sign-ins'
import type {
  ProviderHomesReprovision,
  ProviderSignInResult,
  ResumedSession,
} from '../../../shared/runtime-ipc'
import { onItsWayOut, type SessionSlot } from './session-slot'
import { THE_APP_ITSELF, type Caller, type RuntimeEventSink } from '../conversation-caller'
import {
  type ReprovisionOutcome,
  // ⚑ **710 · R52 — a machine that ran short**, by the errno's code, at a person's own launch.
  transientSetupFailureOf,
  type SessionHandle,
  type RuntimeEvent,
} from '@brobot2/runtime'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type { HostedSession } from './hosted-session'
import {
  providerAuthPolicies,
  providerDefinitions,
  type ProviderAuthOps,
} from '../../providers/index'
import { type ResourceClaim, claimResource } from '../held-resources'
import type { ReopenedEvent } from '../../../shared/conversation-events'
import type { WhatAReopenWaitsFor } from './reopens'
import type { RuntimeHostDeps } from '../host-dependencies'

/** What HomeLaunchesAndSignIns reaches in RuntimeHost, each read only when called. */
interface HomeLaunchesAndSignInsHost {
  slots(): ReadonlyMap<string, SessionSlot>
  launches(): LaunchRegistry
  homeLaunches(): Map<Launch, { key: string; uncertain?: boolean }>
  homeCopyWaitingLaunches(): Set<Launch>
  homeCopyBarriers(): Map<string, { ready: Promise<boolean>; release(replaced: boolean): void }>
  homeCopies(): Map<
    Provider,
    Map<
      string,
      ProviderHomesReprovision['profiles'][number] & {
        connection?: ProviderConnection
        newerOnly?: true
        stillWanted?: () => boolean
      }
    >
  >
  homeCopyRestarts(): Map<string, Promise<void>>
  homeCopyJobs(): Map<string, Promise<void>>
  signInStops(): Set<HostedSession>
  aKeyIsSaved(provider: Provider, connection?: ProviderConnection): boolean
  profiles(provider?: Provider): string[]
  aTurnRunsIn(session: HostedSession): boolean
  whatAReopenWaitsFor(session: HostedSession): WhatAReopenWaitsFor | null
  close(sessionId: string, by: Caller): Promise<void>
  keptStopped(sessionId: string): boolean
  resumeSession(
    sessionId: string,
    sink: RuntimeEventSink | null,
    launchKey: string | null,
    because: ReopenedEvent['because'],
    page: 'handed-on' | 'not-read',
  ): Promise<ResumedSession>
  providerLoginChanged(
    provider: Provider,
    profileId?: string,
    method?: ProviderConnection['authMethod'],
    connectionId?: string,
  ): void
  forgetModels(provider: Provider, connectionId?: string): void
  runSignIn(
    ops: ProviderAuthOps,
    provider: Provider,
    profileId: string,
    key: string,
    port: ResourceClaim,
    credential: ResourceClaim,
    connection?: ProviderConnection,
  ): Promise<ProviderSignInResult>
}

type HomeLaunchesAndSignInsDeps = Pick<
  RuntimeHostDeps,
  'apiKeys' | 'connectionFor' | 'providerAuth'
>

/** A provider's home copies and sign-in: launches that keep a home owned, re-copying a sign-in into each profile's home, and the sign-in itself. */
export class HomeLaunchesAndSignIns {
  constructor(
    private readonly readDeps: () => HomeLaunchesAndSignInsDeps,
    private readonly host: HomeLaunchesAndSignInsHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): HomeLaunchesAndSignInsDeps {
    return this.readDeps()
  }

  /** A launch keeps its home owned after its session slot goes, until process teardown settles. */
  rememberHomeLaunch(
    provider: Provider,
    profileId: string,
    launch: Launch,
    connectionId?: string | null,
  ): void {
    const home = { key: profileSignInKey(provider, profileId, connectionId) }
    this.host.homeLaunches().set(launch, home)
    void launch.settled.then(() => {
      if (this.host.homeLaunches().get(launch)?.uncertain !== true)
        this.host.homeLaunches().delete(launch)
      this.host.homeCopyWaitingLaunches().delete(launch)
      void this.copyHomeWhenIdle(provider, home.key)
    })
  }

  private releaseHomeCopyBarrier(key: string, replaced = false): void {
    this.host.homeCopyBarriers().get(key)?.release(replaced)
    this.host.homeCopyBarriers().delete(key)
  }

  /** Use the existing home-copy gate so every server using this copy stops before its replacement. */
  queueANewerHomeCopy(
    provider: Provider,
    profileId: string,
    /** A real-401 requester may replace a refused copy once siblings are idle. */
    stillWanted?: () => boolean,
    connection?: ProviderConnection,
  ): boolean {
    if (this.host.aKeyIsSaved(provider, connection)) return false
    const key = profileSignInKey(provider, profileId, connection?.id)
    const rows = this.host.homeCopies().get(provider)
    const pending = rows?.get(key)
    const ops = this.deps.providerAuth
    const hasNewerCopy = () =>
      connection === undefined
        ? ops?.hasNewerCopy?.(provider, profileId)
        : ops?.hasNewerCopy?.(provider, profileId, connection)
    if (pending?.state === 'pending') {
      if (pending.newerOnly !== true) return false
      if (stillWanted !== undefined && pending.stillWanted === undefined && !hasNewerCopy()) {
        rows!.set(key, { profileId, state: 'skipped', reason: 'unchanged' })
        this.releaseHomeCopyBarrier(key)
        return false
      }
      if (stillWanted !== undefined) {
        const previous = pending.stillWanted
        pending.stillWanted = () => previous?.() === true || stillWanted()
      }
      if (this.host.homeCopyBarriers().has(key)) return true
    }
    if (!hasNewerCopy()) return false
    const copies = rows ?? new Map()
    this.host.homeCopies().set(provider, copies)
    copies.set(key, {
      profileId,
      state: 'pending',
      ...(connection === undefined ? {} : { connection }),
      newerOnly: true,
      ...(stillWanted === undefined ? {} : { stillWanted }),
    })
    let release!: (replaced: boolean) => void
    const ready = new Promise<boolean>((resolve) => {
      release = resolve
    })
    this.host.homeCopyBarriers().set(key, { ready, release })
    return true
  }

  /** A person's batch request; pending homes are retried at an idle or termination boundary. */
  async reprovisionProviderHomes(
    provider: Provider,
    statusOnly = false,
  ): Promise<ProviderHomesReprovision> {
    if (providerAuthPolicies[provider].copy.reprovisionsEveryHome !== true)
      throw new Error('This provider does not keep a separate sign-in for each agent.')
    let rows = this.host.homeCopies().get(provider)
    const restartActive = [...this.host.homeCopyRestarts().keys()].some((key) =>
      key.startsWith(`${provider}:`),
    )
    if (
      !statusOnly &&
      !restartActive &&
      ![...(rows?.values() ?? [])].some((one) => one.state === 'pending')
    ) {
      rows = new Map(
        this.host
          .profiles(provider)
          .map((profileId) => [
            profileSignInKey(provider, profileId),
            { profileId, state: 'pending' as const },
          ]),
      )
      this.host.homeCopies().set(provider, rows)
      for (const key of rows.keys()) {
        let release!: (replaced: boolean) => void
        const ready = new Promise<boolean>((resolve) => {
          release = resolve
        })
        this.host.homeCopyBarriers().set(key, { ready, release })
      }
      for (const key of rows.keys()) await this.copyHomeWhenIdle(provider, key)
    }
    const profiles = [...(rows?.values() ?? [])].map((one) =>
      one.state === 'pending' ? { profileId: one.profileId, state: one.state } : one,
    )
    return {
      replaced: profiles.filter((one) => one.state === 'replaced').length,
      pending: profiles.filter((one) => one.state === 'pending').length,
      skipped: profiles.filter((one) => one.state === 'skipped').length,
      failed: profiles.filter((one) => one.state === 'failed').length,
      profiles,
    }
  }

  /** Stop idle app-servers before replacing their copy so a late refresh cannot overwrite it. */
  copyHomeWhenIdle(provider: Provider, key: string): Promise<void> {
    const rows = this.host.homeCopies().get(provider)
    const current = this.host.homeCopyRestarts().get(key)
    if (current) return current
    const request = rows?.get(key)
    if (rows === undefined || request?.state !== 'pending') return Promise.resolve()
    const { profileId, connection } = request
    const keySaved = (): boolean =>
      connection === undefined
        ? this.deps.apiKeys?.status(provider).set === true
        : connection.authMethod === 'api-key'
    const copying = this.host.homeCopyJobs().get(key)
    if (copying) return copying
    if (request.newerOnly === true && request.stillWanted?.() === false) {
      delete request.stillWanted
      this.releaseHomeCopyBarrier(key)
    }
    try {
      if (keySaved()) {
        rows.set(key, { profileId, state: 'skipped', reason: 'api-key' })
        this.releaseHomeCopyBarrier(key)
        return Promise.resolve()
      }
    } catch {
      rows.set(key, { profileId, state: 'skipped', reason: 'key-status-unavailable' })
      this.releaseHomeCopyBarrier(key)
      return Promise.resolve()
    }
    const stopFailed = () =>
      [...this.host.homeLaunches().values()].some(
        (home) => home.key === key && home.uncertain === true,
      )
    if (stopFailed()) {
      rows.set(key, { profileId, state: 'failed', reason: 'stop-failed' })
      this.releaseHomeCopyBarrier(key)
      return Promise.resolve()
    }
    const slots = [...this.host.slots().values()].filter(
      (slot) =>
        slot.provider === provider &&
        slot.profileId === profileId &&
        (slot.session === null
          ? (this.host.homeLaunches().get(slot.launch)?.key ??
            profileSignInKey(provider, profileId, slot.connectionId))
          : sessionSignInKey(slot.session)) === key &&
        !this.host.homeCopyWaitingLaunches().has(slot.launch),
    )
    // Former slots can still own a process after a bounded teardown has returned.
    if (
      [...this.host.homeLaunches()].some(
        ([launch, home]) =>
          home.key === key &&
          !this.host.homeCopyWaitingLaunches().has(launch) &&
          !slots.some((slot) => slot.launch === launch),
      )
    )
      return Promise.resolve()
    if (
      slots.some(
        (slot) =>
          slot.session === null ||
          onItsWayOut(slot) ||
          this.host.aTurnRunsIn(slot.session) ||
          this.host.whatAReopenWaitsFor(slot.session) !== null,
      )
    )
      return Promise.resolve()
    const sessions = slots.flatMap((slot) => (slot.session === null ? [] : [slot.session]))
    // Only refused-copy recovery supplies stillWanted; ordinary freshness leaves usable lives alone.
    if (
      request.newerOnly === true &&
      request.stillWanted?.() !== true &&
      sessions.some((session) => session.itsSignInMovedOn !== true)
    )
      return Promise.resolve()
    for (const session of sessions) this.host.signInStops().add(session)
    // Install the gate before closing a provider can admit another probe or launch.
    let copied: ProviderHomesReprovision['profiles'][number] | undefined
    let confirmedStopped = false
    const job = Promise.resolve().then(async () => {
      try {
        await Promise.all(sessions.map((session) => this.host.close(session.id, THE_APP_ITSELF)))
        await Promise.all(sessions.map((session) => session.terminated))
        if (stopFailed()) throw new Error('Provider cleanup could not be confirmed')
        confirmedStopped = true
        // A key saved while the providers stopped outranks this request too.
        if (keySaved()) {
          copied = { profileId, state: 'skipped', reason: 'api-key' }
          return
        }
        const outcome = await this.reprovisionProviderAuth(
          provider,
          profileId,
          request.newerOnly,
          () => !this.host.launches().closed && request.stillWanted?.() !== false,
          connection?.id,
        )
        copied =
          outcome === 'replaced'
            ? { profileId, state: 'replaced' }
            : { profileId, state: 'skipped', reason: 'unchanged' }
      } catch {
        copied = {
          profileId,
          state: 'failed',
          reason: confirmedStopped ? 'copy-failed' : 'stop-failed',
        }
      } finally {
        this.host.homeCopyJobs().delete(key)
        this.releaseHomeCopyBarrier(key, copied?.state === 'replaced')
      }
    })
    this.host.homeCopyJobs().set(key, job)
    const restarting = job
      .then(async () => {
        for (const session of sessions) {
          this.host.signInStops().delete(session)
          if (!confirmedStopped || this.host.launches().closed || this.host.keptStopped(session.id))
            continue
          const alreadyStarting = this.host.slots().get(session.id)
          if (alreadyStarting !== undefined) {
            await alreadyStarting.arrived
            if (this.host.slots().get(session.id)?.session == null)
              copied = { profileId, state: 'failed', reason: 'restart-failed' }
            continue
          }
          const watching =
            session.sink.alive && session.sink.aPersonIsBehindIt ? session.sink : null
          try {
            await this.host.resumeSession(session.id, watching, null, undefined, 'not-read')
          } catch {
            const raced = this.host.slots().get(session.id)
            if (raced !== undefined) await raced.arrived
            if (this.host.slots().get(session.id)?.session == null)
              copied = { profileId, state: 'failed', reason: 'restart-failed' }
          }
        }
        if (rows.get(key)?.state === 'pending' && copied !== undefined) rows.set(key, copied)
      })
      .finally(() => this.host.homeCopyRestarts().delete(key))
    this.host.homeCopyRestarts().set(key, restarting)
    return restarting
  }

  /**
   * Re-copy the machine sign-in. Automatic callers stop its servers first and request newerOnly;
   * an explicit individual request retains its existing replacement behavior.
   *
   * 🔴 **716 · `710` F-4 — a machine that ran short is said as one** (R52's class, at this door).
   * ⛔ Until `716` a person pressing *Copy my machine sign-in* read either the false *"personal Codex
   * auth.json not found … sign in with the codex CLI first"* (the source read's catch-all, now a
   * rethrow in `reprovisionCodexAuth`) or Node's errno whole, with a path — *"EMFILE: too many open
   * files, open '…/codex.lock'"* — from the lock and the temp file, which never had a catch. ⚑ So the
   * words are made HERE, once, by the CODE on the chain (`transientSetupFailureOf`), for every place
   * the copy can meet it. ⛔ Anything else goes on as it came (`provider-auth.test.ts` pins a plain
   * `Error` reaching the window with its own text).
   */
  async reprovisionProviderAuth(
    provider: Provider,
    profileId: string,
    newerOnly?: true,
    stillWanted?: () => boolean,
    connectionId?: string,
  ): Promise<ReprovisionOutcome> {
    const connection = this.theConnectionAGestureMeans(provider, connectionId)
    try {
      return await this.recopy(provider, profileId, newerOnly, stillWanted, connection)
    } catch (error) {
      const shortage = transientSetupFailureOf(error)
      if (shortage === null) throw error
      console.warn(`runtime host did not re-copy a sign-in: ${errorMessage(error)}`)
      throw new Error(
        shortage === 'EMFILE'
          ? 'Your machine sign-in was not copied: BroCrew had too many files open. Quit and reopen BroCrew, then copy it again.'
          : 'Your machine sign-in was not copied: this machine ran short of open files, processes or memory. Close an app you are not using, or quit and reopen BroCrew, then copy it again.',
        { cause: error },
      )
    } finally {
      // ⚑ The login in this home may have moved, as the copy's own menu drop says ({@link recopy}).
      this.host.providerLoginChanged(provider, profileId, 'sign-in', connection?.id)
    }
  }

  /** The re-copy itself — {@link reprovisionProviderAuth}'s, whose door says a shortage in words. */
  /**
   * A start or reopen whose copy of a Codex sign-in Codex itself refused, started once more after
   * that copy was replaced ({@link replaceARefusedCopy}). With no fresher copy to take, the refusal
   * stands; a second refusal is thrown as it came. ⛔ Only on Codex's own answer: a sign-in refused
   * before Codex was asked, and any other failure, is thrown as it came and nothing is replaced.
   * ⚑ And only while this launch is still the one wanted, asked before the copy is touched and
   * again before the second start.
   */
  async startedAfterARefusedCopy(
    provider: Provider,
    profileId: string | null,
    launch: () => Promise<SessionHandle>,
    stillWanted: () => boolean,
    connection?: ProviderConnection,
  ): Promise<SessionHandle> {
    try {
      return await launch()
    } catch (refused) {
      const copy = this.theCopyRefused(provider, refused, connection)
      if (profileId === null || copy === null || !stillWanted()) throw refused
      if (
        !(await this.replaceARefusedCopy(
          provider,
          profileId,
          'at a start',
          copy,
          stillWanted,
          connection,
        ))
      ) {
        throw refused
      }
      if (!stillWanted()) throw refused
      return await launch()
    }
  }

  /**
   * A Codex sign-in's refusal, said with what this app does about one: it replaces the refused copy
   * ({@link replaceARefusedCopy}) and reopens the conversation. ⚑ Said as the error is written,
   * before any fresher copy is looked for, so a surface can say what follows either way. Under the
   * conditions the replacement itself has: a selected sign-in (omitted legacy selections keep
   * saved-key precedence), and the home still holding the copy this conversation's program was
   * started on, which only a provider that keeps a copy for each profile has. ⛔ Where the home
   * holds another by now, nothing is replaced from
   * inside this conversation, and it is not said.
   */
  sayingARefusedCopyIsReplaced(session: HostedSession, event: RuntimeEvent): RuntimeEvent {
    return event.type === 'error' &&
      event.cause === 'auth' &&
      event.onAKey !== true &&
      this.deps.providerAuth !== undefined &&
      !this.host.aKeyIsSaved(session.provider, session.connection) &&
      providerAuthPolicies[session.provider].copy.same(
        session.handle.signInCopyAtLaunch?.(),
        this.theCopyHeldNow(session),
      )
      ? { ...event, replacesRefusedSignIn: true }
      : event
  }

  /**
   * The copy of a Codex sign-in a start was refused for, when Codex itself refused it and this app
   * replaces such a copy; null for every other failure, and for an API-key mode (a legacy
   * selection keeps key precedence).
   */
  private theCopyRefused(
    provider: Provider,
    error: unknown,
    connection?: ProviderConnection,
  ): unknown | null {
    const copy = providerAuthPolicies[provider].copy.refused(error)
    return copy !== null &&
      this.deps.providerAuth !== undefined &&
      !this.host.aKeyIsSaved(provider, connection)
      ? copy
      : null
  }

  /** A Codex conversation's copy of its sign-in as it stands now, by what tells it from another. */
  theCopyHeldNow(session: HostedSession): unknown | null {
    const ops = this.deps.providerAuth
    const copy = providerAuthPolicies[session.provider].copy
    if (copy.read === undefined || !ops) return null
    try {
      const home =
        session.connection === undefined
          ? ops.credentialHome(session.provider, session.profileId)
          : ops.credentialHome(session.provider, session.profileId, session.connection)
      return copy.read(home)
    } catch {
      return null
    }
  }

  /**
   * {@link ProviderAuthOps.replaceARefusedCopy}, under the admission a person's sign-in or re-copy
   * takes: a gesture already changing that home leaves it alone. `copy` is the one Codex refused;
   * a home that holds another by now is left alone. `stillWanted` is asked again by the writer once
   * it holds the home's lock, which it may have waited for. Says whether a fresh copy is in place. The record names the profile and where the copy came from, and nothing of a sign-in.
   */
  async replaceARefusedCopy(
    provider: Provider,
    profileId: string,
    refused: 'at a start' | 'in a turn',
    copy: unknown,
    stillWanted: () => boolean,
    connection?: ProviderConnection,
  ): Promise<boolean> {
    const ops = this.deps.providerAuth
    if (!ops || this.host.aKeyIsSaved(provider, connection)) return false
    let credential: ResourceClaim
    try {
      credential = this.claimCredentialHome(
        ops,
        provider,
        profileId,
        'a refused copy’s replacement',
        connection,
      )
    } catch {
      return false
    }
    try {
      const from = await (connection === undefined
        ? ops.replaceARefusedCopy(provider, profileId, copy, stillWanted)
        : ops.replaceARefusedCopy(provider, profileId, copy, stillWanted, connection))
      if (from === 'not-tried') return false
      console.warn(
        `runtime host replaced profile ${profileId}'s ${providerDescriptor(provider).displayName} sign-in, which ${providerDescriptor(provider).displayName} refused ${refused}, with ${from === 'the-computers' ? "this computer's" : "BroBot's own"}, refreshed later`,
      )
      return true
    } catch (error) {
      console.warn(
        `runtime host did not replace profile ${profileId}'s refused ${providerDescriptor(provider).displayName} sign-in: ${errorMessage(error)}`,
      )
      return false
    } finally {
      credential.release()
      this.host.forgetModels(provider, connection?.id)
    }
  }

  private async recopy(
    provider: Provider,
    profileId: string,
    newerOnly?: true,
    stillWanted?: () => boolean,
    connection?: ProviderConnection,
  ): Promise<ReprovisionOutcome> {
    const ops = this.deps.providerAuth
    if (!ops) throw new Error('this app build cannot re-copy provider sign-ins')
    // 🔴 **The second writer, admitted through the same door as the first since 265 §2.** This method
    // used to delegate immediately, consulting nothing — see {@link claimCredentialHome}.
    const credential = this.claimCredentialHome(ops, provider, profileId, 'a re-copy', connection)
    // ⛔ **A credential landing in this home is an auth change, so the menu for it is dropped**
    // (257 §2) — the same reason as {@link signInProvider}'s, and this is the other door that moves
    // one. ⚠️ AFTER the copy settles rather than before it: a probe that starts mid-copy would
    // otherwise memoize the old account's answer behind the new credential, and dropping the entry
    // last catches that one too. A refusal drops it as well, which costs one re-probe on the next
    // ask and is the cheaper direction to be wrong in.
    //
    // ⚠️ **The release below takes no `after`, and the asymmetry with the sign-in is the point**
    // (293 §2). A re-copy owns no process: when `ops.reprovision` resolves the bytes are on disk and
    // nothing is left that could still write to this home. A sign-in leaves an app-server behind,
    // which is why that path holds its claim against the teardown instead.
    try {
      return await (newerOnly === undefined && connection === undefined
        ? ops.reprovision(provider, profileId)
        : ops.reprovision(provider, profileId, newerOnly, stillWanted, connection))
    } finally {
      credential.release()
      this.host.forgetModels(provider, connection?.id)
    }
  }

  /**
   * 🔴 **One admission for every gesture that can change what is signed in to a home** (265 §2, from
   * 259 lens B finding 2).
   *
   * ## ⛔ What was unguarded
   *
   * {@link signIns} guarded `signInProvider` and nothing else, and
   * {@link reprovisionProviderAuth} delegated straight through. Both resolve the same profile home:
   * a re-copy takes the provider-home lock and atomically replaces `auth.json`, while the Codex
   * app-server finishing an OAuth flow writes that same file and holds no filesystem lock at all. So
   * both could be in flight at once and **either one's success result can be false** — a re-copy that
   * reports `replaced` and is overwritten by the OAuth that lands after it, or a sign-in that probes
   * account A as usable while a late re-copy leaves account B's machine credential on disk.
   *
   * ## ⚠️ Two wrong fixes the reviewer named, and why this is neither
   *
   * ⛔ **Not the component's `busy` flag.** That prevents two clicks in one living component; it is
   * not a host invariant, and 191's window-lifetime gap hands a replacement renderer fresh local
   * `idle` state while the old flow is still host-owned.
   *
   * ⛔ **Not 257's OAuth-port reservation.** That is provider-wide because the redirect port is, and
   * a provider-wide OAuth reservation still does not serialize a writer that runs no OAuth. The key
   * here is the CREDENTIAL HOME, which is the thing both writers actually write.
   *
   * ## ⚑ Refused rather than queued, in both directions
   *
   * 257's rule for the sign-in half is *"refused, never queued"* — a queued OAuth holds a browser tab
   * open against a listener somebody else owns — and the re-copy half inherits it rather than
   * carrying a second policy. A re-copy is short, so the sentence a person reads is one they can act
   * on immediately; a sign-in is long, and the alternative to refusing it is a credential write
   * landing behind their back. The message names the gesture that holds the home, never the path.
   */
  private claimCredentialHome(
    ops: ProviderAuthOps,
    provider: Provider,
    profileId: string,
    gesture: string,
    connection?: ProviderConnection,
  ): ResourceClaim {
    // ⚠️ **Resolved through the ops seam and not from a copy of the layout here.** The key has to be
    // the same string for both writers, and the only way to guarantee that is for one thing to
    // compute it. Synchronous, so nothing runs between deciding and claiming.
    const home =
      connection === undefined
        ? ops.credentialHome(provider, profileId)
        : ops.credentialHome(provider, profileId, connection)
    // 🔴 **Process-wide since 293 §2**, so a second `RuntimeHost` over the same home sees this claim
    // instead of an empty private map of its own. See `held-resources.ts` for the three things the
    // map this replaces could not do.
    const claimed = claimResource(credentialHomeKey(home), gesture)
    if (!claimed.ok) {
      // ⚠️ **Both gestures are named and the HOME is not.** Which one is holding it decides what a
      // person does next, and the path is an internal fact — 085's rule, which this refusal is as
      // subject to as the session ones.
      throw new Error(
        `this profile's ${provider} sign-in is already being changed — ${claimed.holder} is in ` +
          `progress — so ${gesture} was not started. Wait for that to finish and try again.`,
      )
    }
    return claimed.claim
  }

  /** A gesture that names no connection while a key is saved is about the sign-in, never the key. */
  private theConnectionAGestureMeans(
    provider: Provider,
    connectionId: string | undefined,
  ): ProviderConnection | undefined {
    const named =
      connectionId ??
      (this.deps.connectionFor !== undefined && this.host.aKeyIsSaved(provider)
        ? compatibilityConnectionId(provider, 'sign-in')
        : undefined)
    if (named === undefined) return undefined
    const connection = this.deps.connectionFor?.(provider, named)
    if (connection === undefined) throw new ProviderConnectionUnavailable()
    return connection
  }

  /**
   * Sign this profile into its own account, and **resolve only when the browser flow has settled**.
   *
   * One call rather than two (start → URL → later, completed) because the provider's own flow is one
   * gesture: the app-server holds a loopback listener for the redirect, so the process must stay up
   * until it settles anyway, and a surface that had to poll for the answer would be polling a thing
   * this host is already holding. The renderer awaits it with a Cancel beside it, which is
   * {@link cancelProviderSignIn}.
   *
   * ⚠️ **Every wait here is bounded and the teardown is unconditional.** A person who closes the
   * browser tab and forgets would otherwise leave an app-server holding a loopback port for the rest
   * of the app's life — and the review found three ways the "bounded" claim was not true: an
   * unbounded `openExternal`, an unbounded cancel, and a `finally` that could hang after the
   * deadline had already fired. All three are raced now.
   */
  async signInProvider(
    provider: Provider,
    profileId: string,
    connectionId?: string,
  ): Promise<ProviderSignInResult> {
    const connection = this.theConnectionAGestureMeans(provider, connectionId)
    const ops = this.deps.providerAuth
    if (!ops) throw new Error('this app build cannot start provider sign-ins')
    const key = providerDefinitions[provider].signInKey(profileId)
    // ⚠️ **Reserved BEFORE the await, not after** (review finding 5). `has()` → `await` → `set()` is
    // a check-then-act: two clicks in the same tick both passed the check, both spawned an
    // app-server, and the second overwrote the first in the map — leaking a process that held the
    // redirect port. The placeholder claims the key synchronously, so the second call loses.
    //
    // ⛔ **And it refuses HERE, which is before anything opens a browser** (257 §1). Everything the
    // losing call would have done — the home, the app-server, `openExternal` — is below this line, so
    // a refused attempt costs a sentence rather than a browser tab pointed at a redirect that has
    // already moved on. ⚠️ **Refused, never queued**: a queued OAuth flow holds a tab open against a
    // listener somebody else owns, which is the worst of both.
    // 🔴 **Process-wide since 293 §2.** The private map this replaces could not see a second
    // `RuntimeHost`, and — worse — it was deleted before the app-server holding the port had gone.
    // See `held-resources.ts`.
    const port = claimResource(oauthPortKey(provider, profileId), profileId)
    if (!port.ok) throw providerDefinitions[provider].signInConflict(port.holder, profileId)
    // ⛔ **The second reservation, and the ORDER of the two is deliberate** (265 §2). Above is 257's
    // provider-wide OAuth-port claim, whose refusal names the profile holding the browser flow;
    // below is the per-home credential claim, which is what a re-copy also takes. Sign-in versus
    // sign-in therefore keeps the sentence 257 wrote for it, and this one is left to say the thing
    // only it knows: a non-OAuth writer is in the same home.
    let credential: ResourceClaim
    try {
      credential = this.claimCredentialHome(ops, provider, profileId, 'a sign-in', connection)
    } catch (error) {
      port.claim.release() // nothing was started, so nothing has to be waited for
      throw error
    }
    try {
      return await this.host.runSignIn(
        ops,
        provider,
        profileId,
        key,
        port.claim,
        credential,
        connection,
      )
    } finally {
      // ⚠️ **A backstop, and it can only ever fire on a path that started nothing.** `runSignIn`
      // releases both claims itself, against the un-deadlined teardown, and a claim's FIRST release
      // is the one that decides — so this cannot shorten the hold that matters.
      port.claim.release()
      credential.release()
      // ⚑ The provider's login may have moved, as the sign-in's own menu drop says
      // ({@link runSignIn}) — told once its app-server is gone, so a window that asks again reads
      // what it left.
      this.host.providerLoginChanged(provider, profileId, 'sign-in', connection?.id)
    }
  }
}
