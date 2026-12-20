import { type Provider, type ProviderConnection } from '@brobot2/shared'
import type { Launch, LaunchRegistry } from '../launch-registry'
import { profileSignInKey, sessionSignInKey } from './sign-ins'
import type {
  ProviderHomesReprovision,
  ProviderSignInResult,
  ResumedSession,
} from '../../../shared/runtime-ipc'
import { onItsWayOut, type SessionSlot } from './session-slot'
import { THE_APP_ITSELF, type Caller, type RuntimeEventSink } from '../conversation-caller'
import { type ReprovisionOutcome, transientSetupFailureOf } from '@brobot2/runtime'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type { HostedSession } from './hosted-session'
import {
  providerAuthPolicies,
  providerDefinitions,
  type AdmittedSignIn,
} from '../../providers/index'
import type { ReopenedEvent } from '../../../shared/conversation-events'
import type { WhatAReopenWaitsFor } from './reopens'
import type { RuntimeHostDeps } from '../host-dependencies'

/** What HomeLaunchesAndSignIns reaches in RuntimeHost, each read only when called. */
interface HomeLaunchesAndSignInsHost {
  slots(): ReadonlyMap<string, SessionSlot>
  launches(): LaunchRegistry
  homeLaunches(): Map<Launch, { key: string; uncertain?: boolean }>
  homeCopyWaitingLaunches(): Set<Launch>
  homeCopyBarriers(): Map<string, { ready: Promise<void>; release(): void }>
  homeCopies(): Map<
    Provider,
    Map<string, ProviderHomesReprovision['profiles'][number] & { connection?: ProviderConnection }>
  >
  homeCopyRestarts(): Map<string, Promise<void>>
  homeCopyJobs(): Map<string, Promise<void>>
  signInStops(): Set<HostedSession>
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
  providerLoginChanged(provider: Provider, profileId?: string): void
  forgetModels(provider: Provider, connectionId?: string): void
  runSignIn(
    admitted: AdmittedSignIn,
    provider: Provider,
    profileId: string,
    key: string,
    connection: ProviderConnection,
  ): Promise<ProviderSignInResult>
}

type HomeLaunchesAndSignInsDeps = Pick<RuntimeHostDeps, 'door'>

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
  rememberHomeLaunch(provider: Provider, profileId: string, launch: Launch): void {
    const home = { key: profileSignInKey(provider, profileId) }
    this.host.homeLaunches().set(launch, home)
    void launch.settled.then(() => {
      if (this.host.homeLaunches().get(launch)?.uncertain !== true)
        this.host.homeLaunches().delete(launch)
      this.host.homeCopyWaitingLaunches().delete(launch)
      void this.copyHomeWhenIdle(provider, home.key)
    })
  }

  /**
   * A launch in a profile's home, opened once no copy job for that home is running or about to
   * replace the one that was, and recorded against the home. Throws once the registry is closed.
   */
  async openHomeLaunch(provider: Provider, profileId: string, what: string): Promise<Launch> {
    let copying: Promise<void> | undefined
    while (
      (copying = this.host.homeCopyJobs().get(profileSignInKey(provider, profileId))) !== undefined
    )
      await copying
    const launch = this.host.launches().open(what)
    this.rememberHomeLaunch(provider, profileId, launch)
    return launch
  }

  private releaseHomeCopyBarrier(key: string): void {
    this.host.homeCopyBarriers().get(key)?.release()
    this.host.homeCopyBarriers().delete(key)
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
      // The machine sign-in goes into every home, so each is queued on the provider's own sign-in.
      const connection = this.theConnectionAGestureMeans(provider, undefined)
      rows = new Map(
        this.host
          .profiles(provider)
          .map((profileId) => [
            profileSignInKey(provider, profileId),
            { profileId, connection, state: 'pending' as const },
          ]),
      )
      this.host.homeCopies().set(provider, rows)
      for (const key of rows.keys()) {
        let release!: () => void
        const ready = new Promise<void>((resolve) => {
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
    const { profileId, connection } = request as typeof request & { connection: ProviderConnection }
    const notTheProgramLogin = (): boolean =>
      !this.deps.door.runsOnTheProgramLogin(provider, connection.id) ||
      this.deps.door.keys.saved(provider).set
    const copying = this.host.homeCopyJobs().get(key)
    if (copying) return copying
    try {
      if (notTheProgramLogin()) {
        rows.set(key, { profileId, state: 'skipped', reason: 'not-the-program-login' })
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
            profileSignInKey(provider, profileId))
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
        if (notTheProgramLogin()) {
          copied = { profileId, state: 'skipped', reason: 'not-the-program-login' }
          return
        }
        const outcome = await this.reprovisionProviderAuth(
          provider,
          profileId,
          connection.id,
          () => !this.host.launches().closed,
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
        this.releaseHomeCopyBarrier(key)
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

  async reprovisionProviderAuth(
    provider: Provider,
    profileId: string,
    connectionId?: string,
    stillWanted?: () => boolean,
  ): Promise<ReprovisionOutcome> {
    const connection = this.theConnectionAGestureMeans(provider, connectionId)
    try {
      return await this.recopy(provider, profileId, stillWanted, connection)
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
      this.host.providerLoginChanged(provider, profileId)
    }
  }

  private async recopy(
    provider: Provider,
    profileId: string,
    stillWanted: (() => boolean) | undefined,
    connection: ProviderConnection,
  ): Promise<ReprovisionOutcome> {
    const ops = this.deps.door.programLogin
    if (!ops) throw new Error('this app build cannot re-copy provider sign-ins')
    try {
      return await ops.reprovision(provider, profileId, stillWanted, connection)
    } finally {
      this.host.forgetModels(provider, connection.id)
    }
  }

  /** A gesture that names no connection is about the provider's sign-in, never a key. */
  private theConnectionAGestureMeans(
    provider: Provider,
    connectionId: string | undefined,
  ): ProviderConnection {
    const { door } = this.deps
    const named = connectionId ?? [...door.reachedByTheProgramLogin(provider)][0]
    return door.chosen(provider, named)
  }

  async signInProvider(
    provider: Provider,
    profileId: string,
    connectionId?: string,
  ): Promise<ProviderSignInResult> {
    const connection = this.theConnectionAGestureMeans(provider, connectionId)
    const ops = this.deps.door.programLogin
    if (!ops) throw new Error('this app build cannot start provider sign-ins')
    const key = providerDefinitions[provider].signInKey(profileId)
    // Claim before the first await or opening a browser.
    const admitted = ops.claimSignIn(provider, profileId)
    try {
      return await this.host.runSignIn(admitted, provider, profileId, key, connection)
    } finally {
      // Only a path that started nothing still holds the claims here.
      admitted.release()
      this.host.providerLoginChanged(provider, profileId)
    }
  }
}
