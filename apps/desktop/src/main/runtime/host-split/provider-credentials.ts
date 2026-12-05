import {
  additionalConnectionId,
  compatibilityConnectionId,
  type Provider,
  type ProviderConnection,
  providerDescriptor,
  providerRecord,
  SUPPORTED_PROVIDERS,
} from '@brobot2/shared'
import type { HostedSession } from './hosted-session'
import { providerAuthPolicies } from '../../providers/index'
import { keyConnectionAuth } from '../../connections/launch'
import {
  refusedLoginKey,
  profileSignInKey,
  AUTH_CHECK_TIMEOUT_MS,
  signInNotChecked,
} from './sign-ins'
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
import { aLoginRunsWithoutAKey } from '../api-keys'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type { Launch, LaunchRegistry } from '../launch-registry'
import { ProfileUnopenable } from '../../connections/homes'
import type { SessionSlot } from './session-slot'
import type { ModelCatalogues } from '../../connections/catalogues'
import type { CurrentProviderLimitFacts } from '../current-provider-limit-facts'
import type { RuntimeHostDeps } from '../host-dependencies'

/** What ProviderCredentials reaches in RuntimeHost, each read only when called. */
interface ProviderCredentialsHost {
  slots(): ReadonlyMap<string, SessionSlot>
  launches(): LaunchRegistry
  modelCatalogues(): Pick<ModelCatalogues, 'setProviderVersion' | 'forgetProviderModels'>
  providerLimitFacts(): Pick<CurrentProviderLimitFacts, 'retireHistory'>
  homeCopyJobs(): ReadonlyMap<string, Promise<void>>
  rejectedMachineLogins(): Map<string, object>
  now(): number
  providersMoved(message: ProvidersChangedMessage): void
  forgetTheUsageOfALogin(
    provider: Provider,
    method: ProviderConnection['authMethod'],
    inScope: (connectionId: string | null) => boolean,
  ): void
  publishProviderLimitFactsSoon(): void
  letTheWakeUpsWaitingForItsKeyGo(provider: Provider): void
  aKeyIsSaved(provider: Provider, connection?: ProviderConnection): boolean
  connectionFor(provider: Provider, connectionId: string): ProviderConnection | undefined
  logAuthDiagnostic(verb: string, provider: Provider, error: unknown): Record<never, never>
  rememberHomeLaunch(
    provider: Provider,
    profileId: string,
    launch: Launch,
    connectionId?: string | null,
  ): void
  readsAnOlderLogin(session: HostedSession): boolean
}

type ProviderCredentialsDeps = Pick<
  RuntimeHostDeps,
  | 'apiKeys'
  | 'askTheProvider'
  | 'connectionFor'
  | 'keptRules'
  | 'limitsReader'
  | 'programFound'
  | 'providerAuth'
  | 'providerVersions'
  | 'removeKeptRule'
> & { readonly store: Pick<RuntimeHostDeps['store'], 'linkUnrecordedConversations'> }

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

  /**
   * When each provider's saved key was last refused because its account can't pay, and which key
   * that was (its `setAt`), so a key saved since is never the one refused. Kept only while the app
   * runs: after a restart the card shows the key as ready until a turn or a check refuses it again.
   */
  private readonly keyRefusedForBilling = new Map<
    Provider,
    { readonly setAt: number; readonly at: number }
  >()
  private readonly keyChanges = new Map<Provider, number>()
  /** Which saved key (its `setAt`) a provider last rejected on a turn. */
  private readonly rejectedKeys = new Map<Provider, number>()

  /** How many times this provider's saved key has been saved or removed in this run. */
  keyChange(provider: Provider): number {
    return this.keyChanges.get(provider) ?? 0
  }

  /** The login a conversation's refusal is remembered under, or null where it cannot be told. */
  refusedLoginOfSession(session: HostedSession): string | null {
    const remembered = providerAuthPolicies[session.provider].remembersRejectedMachineLogin
    if (remembered?.loginIn === undefined) return refusedLoginKey(session.provider, '')
    const tag = session.handle.signInTag?.() ?? null
    return tag === null ? null : refusedLoginKey(session.provider, tag)
  }

  /** The login a profile's home holds, as {@link refusedLoginOfSession} names it. */
  refusedLoginOfProfile(
    provider: Provider,
    profileId: string,
    connection?: ProviderConnection,
  ): string | null {
    const remembered = providerAuthPolicies[provider].remembersRejectedMachineLogin
    if (remembered?.loginIn === undefined) return refusedLoginKey(provider, '')
    const ops = this.deps.providerAuth
    if (!ops) return null
    try {
      const home =
        connection === undefined
          ? ops.credentialHome(provider, profileId)
          : ops.credentialHome(provider, profileId, connection)
      const login = remembered.loginIn(home)
      return login === null ? null : refusedLoginKey(provider, login)
    } catch {
      return null
    }
  }

  /** Forget a refused login once a sign-in or a working turn shows it works; says whether one was. */
  forgetARefusedLogin(key: string | null, provider: Provider): boolean {
    if (key === null || !this.host.rejectedMachineLogins().delete(key)) return false
    this.host.providersMoved({ what: 'login', provider })
    return true
  }
  private readonly manualAuthChecks = new Map<string, Promise<AuthState>>()

  /** 🔒 **Where a provider's API key stands** — never the key, which the window is not told. */
  async apiKeyStatus(provider: Provider): Promise<ApiKeyStatus> {
    const keys = this.deps.apiKeys
    const status = await (keys?.refreshStatus?.(provider) ??
      keys?.status(provider) ?? {
        provider,
        set: false,
        setAt: null,
        inUse: false,
      })
    if (!status.set) return status
    const rejected = this.rejectedKeys.get(provider) === status.setAt
    const said = rejected ? { ...status, rejected: true as const } : status
    const refused = this.keyRefusedForBilling.get(provider)
    if (refused === undefined || status.setAt !== refused.setAt) return said
    return {
      ...said,
      refusedForBilling: { at: refused.at, aLoginRunsWithoutIt: aLoginRunsWithoutAKey(provider) },
    }
  }

  /**
   * Records what a turn says about the saved key, so the Providers card stops calling a key ready
   * once its account can't pay, and calls it ready again once a turn on it works. Only a life
   * started on the current key counts either way: a conversation still running on a key replaced
   * since says nothing about the new one. A person's local command also completes a turn without
   * reaching the provider, and so can clear a refusal that the next real turn restores.
   */
  noteWhatATurnSaysOfTheKey(
    session: HostedSession,
    event: Extract<RuntimeEvent, { type: 'turn' }>,
  ): void {
    const provider = session.provider
    const onAKey = event.state === 'failed' && event.onAKey === true
    const unpaid = onAKey && event.billingRefused === true
    const rejected = onAKey && event.loginRefused === true
    const worked =
      event.state === 'completed' &&
      (this.keyRefusedForBilling.has(provider) || this.rejectedKeys.has(provider))
    if (!unpaid && !rejected && !worked) return
    const status = this.deps.apiKeys?.status(provider)
    if (status === undefined || !status.set || status.setAt === null) return
    if (session.lifeSince < status.setAt || this.host.readsAnOlderLogin(session)) return
    if (unpaid) this.noteTheKeyRefusedForBilling(provider, status.setAt)
    else if (rejected) this.noteTheKeyRejected(provider, status.setAt)
    else this.letGoOfTheKeysRefusal(provider)
  }

  private noteTheKeyRejected(provider: Provider, setAt: number): void {
    if (this.rejectedKeys.get(provider) === setAt) return
    this.rejectedKeys.set(provider, setAt)
    this.host.providersMoved({ what: 'key', provider })
  }

  private noteTheKeyRefusedForBilling(provider: Provider, setAt: number): void {
    const held = this.keyRefusedForBilling.get(provider)
    this.keyRefusedForBilling.set(provider, { setAt, at: this.host.now() })
    if (held?.setAt !== setAt) this.host.providersMoved({ what: 'key', provider })
  }

  private letGoOfTheKeysRefusal(provider: Provider): void {
    const unpaid = this.keyRefusedForBilling.delete(provider)
    const rejected = this.rejectedKeys.delete(provider)
    if (unpaid || rejected) this.host.providersMoved({ what: 'key', provider })
  }

  /**
   * 🔒 **Keep a person's API key for a provider** — answers where it stands now, and `refused`, in
   * words to act on, when it was not kept. ⛔ Nothing here echoes the key: not the answer, not an
   * error, not a log line. ⚑ A conversation applies its recorded mode at launch or reopen; one
   * already running keeps what it started with. ⚑ No home is rewritten here: a Codex key logs in
   * on the launch that selects it.
   */
  async setApiKey(provider: Provider, key: string): Promise<ApiKeyChanged> {
    const keys = this.deps.apiKeys
    if (!keys) {
      return {
        ...(await this.apiKeyStatus(provider)),
        refused: 'This build of BroCrew cannot keep an API key.',
      }
    }
    const refused = await keys.set(provider, key)
    if (refused !== null) return { ...(await this.apiKeyStatus(provider)), refused }
    return this.theKeyChanged(provider, keys)
  }

  /**
   * 🔒 **Stop using a provider's API key** — answers where it stands now, without changing any
   * conversation's recorded mode.
   */
  async removeApiKey(provider: Provider): Promise<ApiKeyChanged> {
    const keys = this.deps.apiKeys
    if (!keys) return this.apiKeyStatus(provider)
    await keys.remove(provider)
    return this.theKeyChanged(provider, keys)
  }

  /**
   * Link each conversation that recorded no connection to the one it ran on, so that no later change
   * of key moves it. With a key saved beside a sign-in, it ran on the key if it completed a turn in
   * a run started since the key was saved.
   */
  linkOlderConversations(): void {
    if (this.deps.connectionFor === undefined) return
    for (const provider of SUPPORTED_PROVIDERS) {
      const unchosen = this.deps.connectionFor(provider)
      const savedAt = this.deps.apiKeys?.status(provider).setAt ?? null
      const since = unchosen.authMethod === 'sign-in' ? savedAt : null
      this.deps.store.linkUnrecordedConversations(
        provider,
        unchosen.id,
        since === null
          ? undefined
          : { connectionId: compatibilityConnectionId(provider, 'api-key'), since },
      )
    }
  }

  /** A key saved or removed: the windows and the waiting wake-ups follow it. */
  private async theKeyChanged(
    provider: Provider,
    keys: NonNullable<ProviderCredentialsDeps['apiKeys']>,
  ): Promise<ApiKeyChanged> {
    this.keyChanges.set(provider, (this.keyChanges.get(provider) ?? 0) + 1)
    this.keyRefusedForBilling.delete(provider)
    this.rejectedKeys.delete(provider)
    // The model list was read on the route a launch takes, and that route has just changed.
    this.host.modelCatalogues().forgetProviderModels(provider)
    this.providerLoginChanged(provider, undefined, 'api-key')
    this.host.letTheWakeUpsWaitingForItsKeyGo(provider)
    return keys.status(provider)
  }

  /**
   * 🔒 Asks the provider whether it accepts the key that is set, only when a person presses the
   * check ({@link RuntimeHostDeps.askTheProvider}). The answer never quotes the key. What it learns
   * about the key's account is kept
   * for the card: a check that finds the account can't pay marks the key refused, and one that saw
   * a request answered clears that.
   */
  async checkApiKey(provider: Provider): Promise<ApiKeyCheck> {
    const keys = this.deps.apiKeys
    const ask = this.deps.askTheProvider
    if (!keys || !ask)
      return { ok: false, reason: 'This build of BroCrew cannot check an API key.' }
    const card = providerDescriptor(provider).displayName
    const change = this.keyChanges.get(provider)
    const revision = keys.revision?.(provider)
    let setAt: number | null
    let key: string | null
    try {
      if (keys.current !== undefined) {
        const current = await keys.current(provider)
        key = current?.key ?? null
        setAt = current?.setAt ?? null
      } else {
        key = await keys.read(provider)
        setAt = (await (keys.refreshStatus?.(provider) ?? keys.status(provider))).setAt
      }
    } catch (error) {
      return { ok: false, reason: errorMessage(error) }
    }
    if (key === null) {
      return {
        ok: false,
        reason: `No API key is saved for ${card}. Save one under “API key” on the ${card} card first.`,
      }
    }
    const said = await ask(provider, key)
    const status = await (keys.refreshStatus?.(provider) ?? keys.status(provider))
    if (
      this.keyChanges.get(provider) !== change ||
      keys.revision?.(provider) !== revision ||
      status.setAt !== setAt
    )
      return said
    if (!said.ok && said.cannotPay === true && setAt !== null) {
      this.noteTheKeyRefusedForBilling(provider, setAt)
    }
    if (said.ok && said.answeredARequest === true) this.letGoOfTheKeysRefusal(provider)
    return said
  }

  // --- what the Providers screen reads ---

  /**
   * ⚑ **Each provider's program as this install bundles it** ({@link RuntimeHostDeps.providerVersions},
   * which reads each once per run). ⛔ Never rejects: an ask that failed says so.
   */
  async providerVersions(
    connection?: ProviderConnection,
  ): Promise<Readonly<Record<Provider, ProviderVersion>>> {
    const ask = this.deps.providerVersions
    const unsaid = (reason: string): Readonly<Record<Provider, ProviderVersion>> =>
      providerRecord(() => ({ version: null, reason }))
    if (ask === undefined)
      return unsaid('This build of BroCrew cannot say which versions its providers run.')
    let launch: Launch | null = null
    try {
      launch = this.host.launches().open('provider version probe')
      const work = connection === undefined ? ask() : ask(connection)
      this.host.launches().finish(launch, work)
      const versions = await work
      if (connection === undefined) {
        for (const provider of Object.keys(versions) as Provider[]) {
          this.host.modelCatalogues().setProviderVersion(provider, versions[provider].version)
        }
      }
      return versions
    } catch (error) {
      if (launch !== null) this.host.launches().finish(launch)
      console.warn(`runtime host could not read the providers' versions: ${errorMessage(error)}`)
      return unsaid(
        'BroCrew could not read the providers’ versions just now; try again in a moment.',
      )
    }
  }

  /** ⚑ **Every rule an *Always allow* kept beyond its conversation** ({@link RuntimeHostDeps.keptRules}). */
  async keptRules(): Promise<KeptRules> {
    return (await this.deps.keptRules?.()) ?? providerRecord(() => [])
  }

  /**
   * 🔒 **Remove one kept rule from its file** ({@link RuntimeHostDeps.removeKeptRule}) — only one the
   * list holds, which the dependency checks again. ⛔ Never throws: a failed removal says why.
   */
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

  /**
   * ⚑ **What a provider runs on changed** — a key saved or removed (every profile), a sign-in or a
   * re-copy settled (`profileId`'s). Its usage readings were measured against what it ran on
   * before, so they are forgotten until the next one arrives, and every window is told both.
   * ⚑ A conversation already running keeps what it started with, so what it reads from now on is
   * an older login's and is not kept ({@link HostedSession.runsOnAnOlderLogin}).
   */
  providerLoginChanged(
    provider: Provider,
    profileId?: string,
    method: ProviderConnection['authMethod'] = 'sign-in',
    connectionId?: string,
  ): void {
    this.deps.limitsReader?.signInChanged()
    this.host.providerLimitFacts().retireHistory()
    this.host.publishProviderLimitFactsSoon()
    const inScope = (id?: string | null): boolean =>
      connectionId === undefined ||
      additionalConnectionId(provider, id) === additionalConnectionId(provider, connectionId)
    for (const { session } of this.host.slots().values()) {
      if (
        session !== null &&
        session !== undefined &&
        session.provider === provider &&
        inScope(session.connection?.id) &&
        (profileId === undefined || session.profileId === profileId) &&
        (session.connection === undefined || session.connection.authMethod === method)
      ) {
        session.runsOnAnOlderLogin = true
      }
    }
    this.host.forgetTheUsageOfALogin(provider, method, inScope)
    this.host.providersMoved({ what: 'login', provider })
  }

  /** A successful native setup changes what future launches can use; windows must ask again. */
  providerSetupCompleted(provider: Provider, kind: 'install' | 'signIn' = 'signIn'): void {
    if (kind === 'signIn') this.host.rejectedMachineLogins().delete(refusedLoginKey(provider, ''))
    this.host.modelCatalogues().forgetProviderModels(provider)
    this.providerLoginChanged(provider)
  }

  /**
   * Whether this profile's credential can run a turn.
   *
   * ⚠️ **The home is resolved by the ops, not by `prepareProviderHome`** (review findings 4/17/19).
   * That function is the SESSION-launch path and copies a credential as a side effect, so asking a
   * question used to write one — and on a machine with no `~/.codex/auth.json` it threw instead of
   * answering `absent`, which is the one state this exists to distinguish. See
   * `createProviderAuthOps` for the directory-only provisioning that replaced it.
   *
   * Bounded, like every other provider round trip in this file: for Codex the check spawns a real
   * app-server, and a spawn that hangs must become "could not ask" rather than a promise the
   * renderer waits on forever with its buttons disabled.
   *
   * ⛔ **And the deadline releases the WAITER, not the work** (185, from 182 H2). `withDeadline`'s
   * own docblock says so; on this path the work is a detached `codex app-server`, so for the whole limit
   * the app said `unknown` and then walked away from a live child holding the home's boot gate —
   * 5/5 trials, surviving the app's own quit. The controller below is what the deadline hands the
   * child to.
   */
  checkProviderAuth(
    provider: Provider,
    profileId: string,
    probe = false,
    connectionId?: string,
  ): Promise<AuthState> {
    if (connectionId !== undefined && this.deps.connectionFor === undefined)
      return Promise.resolve({
        state: 'unknown',
        reason: 'This app build cannot check a named connection.',
      })
    const named = connectionId ?? this.theSignInBesideAKey(provider)
    const connection = named === undefined ? undefined : this.host.connectionFor(provider, named)
    // A key is not asked about by a sign-in check: where it stands is what is saved of it.
    if (connection?.authMethod === 'api-key')
      return this.apiKeyStatus(provider).then(keyConnectionAuth)
    if (!probe) return this.runProviderAuthCheck(provider, profileId, false, connection)
    const key =
      connection === undefined
        ? `${provider}:${profileId}`
        : JSON.stringify([provider, profileId, connection.id])
    const held = this.manualAuthChecks.get(key)
    if (held !== undefined) return held
    const work = this.runProviderAuthCheck(provider, profileId, true, connection).finally(() => {
      if (this.manualAuthChecks.get(key) === work) this.manualAuthChecks.delete(key)
    })
    this.manualAuthChecks.set(key, work)
    return work
  }

  /** With a key saved beside a sign-in, an unnamed check is of what a new conversation runs on. */
  private theSignInBesideAKey(provider: Provider): string | undefined {
    if (!this.host.aKeyIsSaved(provider)) return undefined
    const unasked = this.deps.connectionFor?.(provider)
    return unasked?.authMethod === 'sign-in' ? unasked.id : undefined
  }

  private async runProviderAuthCheck(
    provider: Provider,
    profileId: string,
    probe: boolean,
    connection?: ProviderConnection,
  ): Promise<AuthState> {
    const ops = this.deps.providerAuth
    if (!ops) return { state: 'unknown', reason: 'this app build cannot check provider sign-ins' }
    // ⛔ **The one door, and it is the SAME door a session start goes through** (202, from 191 H1).
    // This method used to make its own `AbortController` and add it to a private set that only
    // `closeAll` read — so a quit fenced nothing: `closeAdmission()` refused new SESSIONS while this
    // IPC stayed callable, took a snapshot of that set, and walked on. A renderer command queued
    // behind the quit could then spawn a detached app-server the shutdown pass had already gone
    // past, and the app exited with the child and its loopback listener alive.
    //
    // `open` throws once admission is closed, so the refusal is the registry's rather than a flag of
    // ours — and it is the same sentence a refused session gets.
    let launch: Launch
    try {
      let copying: Promise<void> | undefined
      while (
        (copying = this.host
          .homeCopyJobs()
          .get(profileSignInKey(provider, profileId, connection?.id))) !== undefined
      )
        await copying
      launch = this.host.launches().open(`${provider} sign-in check`)
      this.host.rememberHomeLaunch(provider, profileId, launch, connection?.id)
    } catch {
      // ⚠️ `unknown`, in this method's own vocabulary. A quit is one more way of not getting an
      // answer, and it says nothing at all about the credential (098's rule).
      return { state: 'unknown', reason: 'BroCrew is shutting down, so it did not ask.' }
    }
    // ⚠️ **`finish` is called immediately and ownership OUTLIVES it** (068 finding 2, and the whole
    // of 191 H2). `probeCodexAuthInHome` closes its transport in a `finally`, and `close()` is a
    // bounded stdin→SIGTERM→SIGKILL of the group — so this promise settling IS the child being down,
    // whereas the ten-second deadline below settles only the waiter. Registering the un-deadlined
    // promise is what makes `closeAll`'s drain wait for the process rather than for our patience.
    const refusedLogin = this.refusedLoginOfProfile(provider, profileId, connection)
    const rejected =
      refusedLogin === null ? undefined : this.host.rejectedMachineLogins().get(refusedLogin)
    const work = Promise.resolve().then(() => {
      if (launch.signal.aborted)
        return { state: 'unknown' as const, reason: 'The sign-in check was cancelled.' }
      if (probe) {
        const reading =
          connection === undefined
            ? ops.probe?.(provider, profileId, launch.signal)
            : ops.probe?.(provider, profileId, launch.signal, connection)
        return (
          reading ?? {
            state: 'unknown' as const,
            reason: 'This app build cannot probe this sign-in.',
          }
        )
      }
      return connection === undefined
        ? ops.check(provider, profileId, launch.signal)
        : ops.check(provider, profileId, launch.signal, connection)
    })
    this.host.launches().finish(launch, work)
    try {
      const result = await withDeadline(work, AUTH_CHECK_TIMEOUT_MS, 'provider sign-in check')
      if (launch.signal.aborted || this.host.launches().closed)
        return { state: 'unknown', reason: 'The sign-in check was cancelled.' }
      if (
        result.state !== 'usable' ||
        result.login === 'api-key' ||
        (connection === undefined && this.host.aKeyIsSaved(provider))
      )
        return result
      const remembered = providerAuthPolicies[provider].remembersRejectedMachineLogin
      if (
        probe &&
        remembered?.aCheckEndsIt !== false &&
        rejected !== undefined &&
        this.host.rejectedMachineLogins().get(refusedLogin!) === rejected
      ) {
        this.forgetARefusedLogin(refusedLogin, provider)
      }
      return refusedLogin !== null &&
        this.host.rejectedMachineLogins().has(refusedLogin) &&
        remembered !== undefined
        ? { state: 'stale', reason: remembered.says }
        : result
    } catch (error) {
      // ⛔ Aborted before the sentence is written, so "we could not ask" and "nothing of ours is
      // still running" become true in the same breath rather than a whole limit apart.
      this.host.launches().cancel(launch)
      // ⛔ **This app declining to ask is not the provider failing to answer** (197 §2, from 190 H2
      // and 086). The refusal below carries the whole reason — no such profile, or an existing one
      // spelled differently — and folding it into *"could not ask"* would describe a spawn that
      // hung. Still `unknown`, because we genuinely did not ask; the sentence is what differs.
      if (error instanceof ProfileUnopenable) return { state: 'unknown', reason: error.message }
      // ⚠️ `unknown`, never `absent`: a question we could not get an answer to says nothing about
      // the credential, and the reason is OURS rather than the provider's — see `probeCodexAuth`
      // for why a raw transport diagnostic must not become user-facing copy.
      // A provider that was only too slow is said apart from a question that failed: the first
      // often answers at the next ask.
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
