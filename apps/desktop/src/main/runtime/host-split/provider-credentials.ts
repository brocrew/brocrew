import type { ConnectionView } from '../../../shared/connection-views'
import {
  type Provider,
  type ProviderConnection,
  providerDescriptor,
  providerRecord,
  SUPPORTED_PROVIDERS,
} from '@brobot2/shared'
import type {
  AddedProviderConnection,
  UpdateProviderConnectionInput,
} from '../../../shared/provider-connection-edit'
import type { HostedSession } from './hosted-session'
import {
  loginReaders,
  providerAuthPolicies,
  weighedSignInCheck,
  type KeyAnswer,
} from '../../providers/index'
import { refusedLoginKey, AUTH_CHECK_TIMEOUT_MS, signInNotChecked } from './sign-ins'
import {
  type AuthState,
  type RuntimeEvent,
  withDeadline,
  didNotAnswerInTime,
} from '@brobot2/runtime'
import type {
  ApiKeyStatus,
  ApiKeyChanged,
  ApiKeyCheck,
  ProviderVersion,
  KeptRules,
  KeptRuleRemoved,
  ProviderSetup,
  ProvidersChangedMessage,
} from '../../../shared/runtime-ipc'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type { Launch, LaunchRegistry } from '../launch-registry'
import { ProfileUnopenable } from '../../profiles'
import type { SessionSlot } from './session-slot'
import type { ModelCatalogues } from '../../models/catalogues'
import type { CurrentProviderLimitFacts } from '../current-provider-limit-facts'
import type { RuntimeHostDeps } from '../host-dependencies'

/** What ProviderCredentials reaches in RuntimeHost, each read only when called. */
interface ProviderCredentialsHost {
  slots(): ReadonlyMap<string, SessionSlot>
  launches(): LaunchRegistry
  modelCatalogues(): Pick<ModelCatalogues, 'setProviderVersion' | 'forgetProviderModels'>
  providerLimitFacts(): Pick<CurrentProviderLimitFacts, 'retireHistory' | 'signInChanged'>
  bumpTheLimitEpoch(): void
  releaseForSignInChange(provider: Provider, lifeSince: number, changed: readonly string[]): void
  forgetTheWalls(): void
  signInChangedAt(): Map<Provider, number>
  doubtTheUsage(provider: Provider): void
  forgetTheUsage(provider: Provider, connections: ReadonlySet<string | null>): void
  rejectedMachineLogins(): Map<string, object>
  now(): number
  providersMoved(message: ProvidersChangedMessage): void
  forgetTheUsageOfALogin(provider: Provider, changedKey?: string): void
  publishProviderLimitFactsSoon(): void
  letTheWakeUpsWaitingForItsKeyGo(connectionId: string): void
  connectionFor(provider: Provider, connectionId: string): ProviderConnection
  logAuthDiagnostic(verb: string, provider: Provider, error: unknown): Record<never, never>
  openHomeLaunch(provider: Provider, profileId: string, what: string): Promise<Launch>
  readsAnOlderLogin(session: HostedSession): boolean
  publishStateIfChanged(session: HostedSession): void
}

type ProviderCredentialsDeps = Pick<
  RuntimeHostDeps,
  | 'door'
  | 'keptRules'
  | 'limitsReader'
  | 'programFound'
  | 'providerVersion'
  | 'providerVersions'
  | 'removeKeptRule'
  | 'signInChanges'
> & {
  readonly store: Pick<RuntimeHostDeps['store'], 'connectionOf' | 'linkUnrecordedConversations'>
}

/** The credential a profile runs on: the saved API key, refused sign-ins, the Providers screen's reads, and the sign-in check. */
export class ProviderCredentials {
  constructor(
    private readonly readDeps: () => ProviderCredentialsDeps,
    private readonly host: ProviderCredentialsHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): ProviderCredentialsDeps {
    return this.readDeps()
  }

  // --- the credential a profile runs on (098) ---

  /** The count of key changes in this run at each connection's latest one. */
  private readonly keyChanges = new Map<string, number>()
  private keyChangeCount = 0

  /** A mark a life takes at its start, to ask later whether its connection's key changed since. */
  keyChange(): number {
    return this.keyChangeCount
  }

  keyChangedSince(connectionId: string, mark: number): boolean {
    return (this.keyChanges.get(connectionId) ?? 0) > mark
  }

  private readonly removals = new Map<string, number>()

  removalsOf(connectionId: string): number {
    return this.removals.get(connectionId) ?? 0
  }

  /** Counted before the removal's awaits, so a start checking meanwhile already sees it. */
  private aRemovalBegins(connectionId: string): void {
    this.removals.set(connectionId, this.removalsOf(connectionId) + 1)
  }

  /** The first key's removal moves what ran on it, so each open conversation is told where it went. */
  private theConnectionWasRemoved(connectionId: string): void {
    this.aRemovalBegins(connectionId)
    for (const { session } of this.host.slots().values()) {
      if (session?.connection.id !== connectionId) continue
      const now = this.deps.store.connectionOf(session.id)
      if (!now || now === connectionId) continue
      session.recordedOn = now
      this.host.publishStateIfChanged(session)
    }
  }

  /** The login a conversation's refusal is remembered under, or null where it cannot be told. */
  refusedLoginOfSession(session: HostedSession): string | null {
    if (loginReaders[session.provider] === undefined) return refusedLoginKey(session.provider, '')
    const tag = session.handle.signInTag?.() ?? null
    return tag === null ? null : refusedLoginKey(session.provider, tag)
  }

  /** The login a profile's home holds, as {@link refusedLoginOfSession} names it. */
  refusedLoginOfProfile(provider: Provider, profileId: string): string | null {
    const loginIn = loginReaders[provider]
    if (loginIn === undefined) return refusedLoginKey(provider, '')
    const ops = this.deps.door.programLogin
    if (!ops) return null
    try {
      const home = ops.credentialHome(provider, profileId)
      const login = loginIn(home)
      return login === null ? null : refusedLoginKey(provider, login)
    } catch {
      return null
    }
  }

  forgetARefusedLogin(key: string | null, provider: Provider): boolean {
    if (key === null || !this.host.rejectedMachineLogins().delete(key)) return false
    this.host.providersMoved({ what: 'login', provider })
    return true
  }
  private readonly manualAuthChecks = new Map<string, Promise<AuthState>>()

  /** 🔒 **Where a connection's API key stands** — never the key, which the window is not told. */
  apiKeyStatus(provider: Provider, connectionId?: string): Promise<ApiKeyStatus> {
    return this.deps.door.keys.status(provider, connectionId)
  }

  noteWhatATurnSaysOfTheKey(
    session: HostedSession,
    event: Extract<RuntimeEvent, { type: 'turn' }>,
  ): void {
    const provider = session.provider
    // A turn speaks for its own connection's key, never another's; one with no saved key for none.
    const id = session.connection.id
    const onAKey = event.state === 'failed' && event.onAKey === true
    const unpaid = onAKey && event.billingRefused === true
    const rejected = onAKey && event.loginRefused === true
    const worked = event.state === 'completed' && this.deps.door.keys.refusals.holds(id)
    if (!unpaid && !rejected && !worked) return
    const status = this.deps.door.keys.saved(provider, id)
    if (!status.set || status.setAt === null) return
    if (session.lifeSince < status.setAt || this.host.readsAnOlderLogin(session)) return
    this.noteTheKeyAnswer(
      provider,
      id,
      status.setAt,
      unpaid ? 'unpaid' : rejected ? 'rejected' : 'worked',
    )
  }

  private noteTheKeyAnswer(provider: Provider, id: string, setAt: number, answer: KeyAnswer): void {
    if (this.deps.door.keys.refusals.note(id, setAt, answer, this.host.now()))
      this.host.providersMoved({ what: 'key', provider })
  }

  async setApiKey(provider: Provider, key: string, connectionId?: string): Promise<ApiKeyChanged> {
    const saved = await this.deps.door.keys.set(provider, key, connectionId)
    if (saved.refused !== undefined) return { ...saved.status, refused: saved.refused }
    this.theKeyChanged(provider, saved.connectionId)
    return saved.status
  }

  /**
   * 🔒 **Stop using a connection's API key** — answers where it stands now. An added connection keeps
   * its records; the first key's row is for the next key, so what ran on it moves off it.
   */
  async removeApiKey(provider: Provider, connectionId?: string): Promise<ApiKeyChanged> {
    this.aRemovalBegins(this.deps.door.keys.connectionFor(provider, connectionId))
    const removed = await this.deps.door.keys.forget(provider, connectionId)
    this.theKeyChanged(provider, removed.connectionId)
    if (removed.movedItsRecords) {
      this.theConnectionWasRemoved(removed.connectionId)
      this.host.providersMoved({ what: 'connections', provider })
    }
    return removed.status
  }

  /** A new key connection with its key; a key that is not kept leaves no connection behind. */
  async addConnection(input: {
    readonly provider: Provider
    readonly name: string
    readonly key: string
  }): Promise<AddedProviderConnection> {
    const added = await this.deps.door.keys.add(input)
    if ('refused' in added) return added
    this.theKeyChanged(input.provider, added.connection.id)
    this.host.providersMoved({ what: 'connections', provider: input.provider })
    return added
  }

  addServer(input: {
    readonly provider: Provider
    readonly name: string
    readonly host: string
  }): ConnectionView {
    const added = this.deps.door.connections.addServer(input)
    this.host.providersMoved({ what: 'connections', provider: input.provider })
    return added
  }

  async removeConnection(input: {
    readonly provider: Provider
    readonly connectionId: string
  }): Promise<void> {
    this.aRemovalBegins(input.connectionId)
    await this.deps.door.connections.remove(input.connectionId, input.provider)
    this.theKeyChanged(input.provider, input.connectionId)
    this.theConnectionWasRemoved(input.connectionId)
    this.host.providersMoved({ what: 'connections', provider: input.provider })
  }

  async updateConnection(input: UpdateProviderConnectionInput): Promise<ProviderConnection> {
    const { provider, connectionId, name, description } = input
    await this.deps.door.connections.update(connectionId, {
      provider,
      name,
      description: description ?? null,
    })
    this.host.providersMoved({ what: 'connections', provider })
    return this.deps.door.recorded().find((one) => one.id === connectionId)!
  }

  linkOlderConversations(): void {
    for (const provider of SUPPORTED_PROVIDERS) {
      const { connectionId, keySince } = this.deps.door.unrecorded(provider)
      this.deps.store.linkUnrecordedConversations(provider, connectionId, keySince)
    }
  }

  /** A key saved or removed: the windows and the waiting wake-ups follow it. */
  private theKeyChanged(provider: Provider, id: string): void {
    this.keyChanges.set(id, ++this.keyChangeCount)
    this.providerLoginChanged(provider, undefined, id)
    this.host.letTheWakeUpsWaitingForItsKeyGo(id)
  }

  /**
   * 🔒 Asks the provider whether it accepts the key that is set, only when a person presses the
   * check. The answer never quotes the key.
   */
  async checkApiKey(provider: Provider, connectionId?: string): Promise<ApiKeyCheck> {
    const { said, changed } = await this.deps.door.keys.check(provider, connectionId)
    if (changed) this.host.providersMoved({ what: 'key', provider })
    return said
  }

  // --- what the Providers screen reads ---

  async providerVersions(
    connection?: ProviderConnection,
  ): Promise<Readonly<Record<Provider, ProviderVersion>>> {
    const ask = this.deps.providerVersions
    const unsaid = (reason: string): Readonly<Record<Provider, ProviderVersion>> =>
      providerRecord(() => ({ version: null, reason }))
    if (ask === undefined)
      return unsaid('This build of BroCrew cannot say which versions its providers run.')
    const versions = await this.readVersions(
      () => (connection === undefined ? ask() : ask(connection)),
      unsaid,
    )
    if (connection === undefined) {
      for (const provider of Object.keys(versions) as Provider[]) {
        this.host.modelCatalogues().setProviderVersion(provider, versions[provider].version)
      }
    }
    return versions
  }

  /** One connection's own provider version: only that provider's reader is asked. */
  async providerVersionOf(connection: ProviderConnection): Promise<ProviderVersion> {
    const ask = this.deps.providerVersion
    if (ask === undefined)
      return {
        version: null,
        reason: 'This build of BroCrew cannot say which versions its providers run.',
      }
    return this.readVersions(
      () => ask(connection),
      (reason) => ({ version: null, reason }),
    )
  }

  /** A version read as one tracked launch; a failure answers `unsaid` with the reason a person sees. */
  private async readVersions<T>(read: () => Promise<T>, unsaid: (reason: string) => T): Promise<T> {
    let launch: Launch | null = null
    try {
      launch = this.host.launches().open('provider version probe')
      const work = read()
      this.host.launches().finish(launch, work)
      return await work
    } catch (error) {
      if (launch !== null) this.host.launches().finish(launch)
      console.warn(`runtime host could not read the providers' versions: ${errorMessage(error)}`)
      return unsaid(
        'BroCrew could not read the providers’ versions just now; try again in a moment.',
      )
    }
  }

  async keptRules(): Promise<KeptRules> {
    return (await this.deps.keptRules?.()) ?? providerRecord(() => [])
  }

  removeKeptRule(input: { provider: Provider; file: string; kept: string }): KeptRuleRemoved {
    const remove = this.deps.removeKeptRule
    if (remove === undefined) {
      return { removed: false, why: 'This build of BroCrew cannot remove a kept rule.' }
    }
    try {
      return remove(input)
    } catch (error) {
      return { removed: false, why: errorMessage(error) }
    }
  }

  /**
   * How a person puts each provider's own login here: Claude's signs in with the Claude Code they
   * have, by its full path. Codex signs in inside this app, so it has none.
   */
  providerSetup(): Readonly<Record<Provider, ProviderSetup | null>> {
    return providerRecord((provider) =>
      providerAuthPolicies[provider].setup(
        process.platform,
        () => this.deps.programFound?.[provider]?.() ?? null,
      ),
    )
  }

  /** Publish the provider's existing sentence only when this launch renewed its login. */
  renewalNotice(provider: Provider, renewed: boolean): { readonly loginRenewed?: string } {
    const text = providerAuthPolicies[provider].renewedNotice
    return renewed && text !== null ? { loginRenewed: text } : {}
  }

  /** The running lives of a provider; every credential change picks the ones it reaches from these. */
  private livesOf(provider: Provider): HostedSession[] {
    return [...this.host.slots().values()].flatMap(({ session }) =>
      session?.provider === provider ? [session] : [],
    )
  }

  /** Whether a change of the program's own login reaches what this life runs on. */
  private theProgramLoginReaches(session: HostedSession): boolean {
    return this.deps.door.reachedByTheProgramLogin(session.provider).has(session.connection.id)
  }

  providerLoginChanged(provider: Provider, profileId?: string, changedKey?: string): void {
    this.deps.limitsReader?.signInChanged()
    this.host.providerLimitFacts().retireHistory()
    this.host.publishProviderLimitFactsSoon()
    const reached =
      changedKey === undefined
        ? this.deps.door.reachedByTheProgramLogin(provider)
        : new Set([changedKey])
    for (const session of this.livesOf(provider)) {
      if (
        reached.has(session.connection.id) &&
        (profileId === undefined || session.profileId === profileId)
      ) {
        session.runsOnAnOlderLogin = true
      }
    }
    this.host.forgetTheUsageOfALogin(provider, changedKey)
    this.host.providersMoved({ what: 'login', provider })
  }

  /**
   * A conversation found its login moved. Answers whether the work that waited on the sign-in goes.
   * A connection's own login moves only what is on that connection id; the program's login goes
   * through {@link noteASignInChange}.
   */
  aLifesLoginMoved(session: HostedSession): boolean {
    if (this.theProgramLoginReaches(session)) {
      return this.noteASignInChange(
        session.provider,
        session.lifeSince,
        session.handle.signInTag?.() ?? null,
        session.id,
      )
    }
    const connectionId = session.connection.id
    for (const peer of this.livesOf(session.provider)) {
      if (peer.connection.id === connectionId) peer.runsOnAnOlderLogin = true
    }
    this.host.forgetTheUsage(session.provider, new Set<string | null>([connectionId]))
    return false
  }

  noteASignInChange(
    provider: Provider,
    lifeSince: number,
    oldTag: string | null,
    reporter: string,
  ): boolean {
    this.deps.limitsReader?.signInChanged()
    const onTheSignIn = providerDescriptor(provider).signIn.changeReaches === 'lives-on-the-sign-in'
    const lives = this.livesOf(provider).filter((session) => this.theProgramLoginReaches(session))
    if (onTheSignIn) {
      // A sign-in every profile shares moves the reporter and the lives on the account it named,
      // wherever they are, that began strictly before it: two lives begun at one clock reading are
      // not ordered. A later one, or one on a key or an account nobody can name, is left to its own
      // check, and no moment for the whole provider is set.
      for (const session of lives) {
        if (
          oldTag !== null &&
          session.handle.signInTag?.() === oldTag &&
          (session.id === reporter || session.lifeSince < lifeSince)
        ) {
          session.runsOnAnOlderLogin = true
        }
      }
    } else {
      // Lives that began no later than the reporter used the previous login. Later lives can match
      // a confirmed native account tag. Claude has no tag, so its later lives are marked only by
      // their own turn gate when they next send (assertSignInCurrent).
      const olderLogins = new Set<string>()
      for (const session of lives) {
        if (session.lifeSince <= lifeSince) {
          session.runsOnAnOlderLogin = true
          const tag = session.handle.signInTag?.() ?? null
          if (tag !== null) olderLogins.add(tag)
        }
      }
      for (const session of lives) {
        if (olderLogins.has(session.handle.signInTag?.() ?? '')) session.runsOnAnOlderLogin = true
      }
    }
    const changed = lives.flatMap((session) =>
      session.runsOnAnOlderLogin === true ? [session.id] : [],
    )
    this.host.bumpTheLimitEpoch()
    this.host.providerLimitFacts().signInChanged(changed)
    this.host.releaseForSignInChange(provider, lifeSince, changed)
    this.host.publishProviderLimitFactsSoon()
    if (onTheSignIn) return false
    const noted = this.host.signInChangedAt().get(provider)
    if (noted !== undefined && lifeSince < noted) return false
    this.host.signInChangedAt().set(provider, this.host.now())
    this.host.doubtTheUsage(provider)
    this.host.forgetTheWalls()
    try {
      this.deps.signInChanges?.write(this.host.signInChangedAt())
    } catch (error) {
      console.warn(`runtime host could not keep the sign-in change: ${errorMessage(error)}`)
    }
    return true
  }

  /** A successful native setup changes what future launches can use; windows must ask again. */
  providerSetupCompleted(provider: Provider, kind: 'install' | 'signIn' = 'signIn'): void {
    if (kind === 'signIn') this.host.rejectedMachineLogins().delete(refusedLoginKey(provider, ''))
    const catalogues = this.host.modelCatalogues()
    if (kind === 'signIn') {
      for (const id of this.deps.door.reachedByTheProgramLogin(provider))
        catalogues.forgetProviderModels(provider, id)
    } else catalogues.forgetProviderModels(provider)
    this.providerLoginChanged(provider)
  }

  checkProviderAuth(
    provider: Provider,
    profileId: string,
    probe = false,
    connectionId?: string,
  ): Promise<AuthState> {
    // Unnamed, it is of what a new conversation runs on.
    const connection = this.deps.door.chosen(provider, connectionId)
    // Where Connections itself knows how it stands, as for a saved key, the program is not asked.
    const own = this.deps.door.ownStanding(connection.id)
    if (own) return own.then((standing) => standing.auth)
    if (!probe) return this.runProviderAuthCheck(provider, profileId, false, connection)
    const key = JSON.stringify([provider, profileId, connection.id])
    const held = this.manualAuthChecks.get(key)
    if (held !== undefined) return held
    const work = this.runProviderAuthCheck(provider, profileId, true, connection).finally(() => {
      if (this.manualAuthChecks.get(key) === work) this.manualAuthChecks.delete(key)
    })
    this.manualAuthChecks.set(key, work)
    return work
  }

  private async runProviderAuthCheck(
    provider: Provider,
    profileId: string,
    probe: boolean,
    connection: ProviderConnection,
  ): Promise<AuthState> {
    const ops = this.deps.door.programLogin
    if (!ops) return { state: 'unknown', reason: 'this app build cannot check provider sign-ins' }
    let launch: Launch
    try {
      launch = await this.host.openHomeLaunch(provider, profileId, `${provider} sign-in check`)
    } catch {
      return { state: 'unknown', reason: 'BroCrew is shutting down, so it did not ask.' }
    }
    const refusedLogin = this.refusedLoginOfProfile(provider, profileId)
    const rejected =
      refusedLogin === null ? undefined : this.host.rejectedMachineLogins().get(refusedLogin)
    const work = Promise.resolve().then(() => {
      if (launch.signal.aborted)
        return { state: 'unknown' as const, reason: 'The sign-in check was cancelled.' }
      if (probe) {
        const reading = ops.probe?.(provider, profileId, launch.signal, connection)
        return (
          reading ?? {
            state: 'unknown' as const,
            reason: 'This app build cannot probe this sign-in.',
          }
        )
      }
      return ops.check(provider, profileId, launch.signal, connection)
    })
    this.host.launches().finish(launch, work)
    try {
      const result = await withDeadline(work, AUTH_CHECK_TIMEOUT_MS, 'provider sign-in check')
      if (launch.signal.aborted || this.host.launches().closed)
        return { state: 'unknown', reason: 'The sign-in check was cancelled.' }
      const weighed = weighedSignInCheck(result, {
        reached: this.deps.door.reachedByTheProgramLogin(provider).has(connection.id),
        probe,
        remembers: providerAuthPolicies[provider].remembersRejectedMachineLogin,
        before: rejected,
        now:
          refusedLogin === null ? undefined : this.host.rejectedMachineLogins().get(refusedLogin),
      })
      if (weighed.endsTheRefusal) this.forgetARefusedLogin(refusedLogin, provider)
      return weighed.auth
    } catch (error) {
      // Abort before writing the sentence so nothing remains running when we report it.
      this.host.launches().cancel(launch)
      if (error instanceof ProfileUnopenable) return { state: 'unknown', reason: error.message }
      const tooSlow = didNotAnswerInTime(error)
      return {
        state: 'unknown',
        reason: signInNotChecked(tooSlow),
        ...(tooSlow ? { timedOut: true as const } : {}),
        ...this.host.logAuthDiagnostic('check', provider, error),
      }
    }
  }
}
