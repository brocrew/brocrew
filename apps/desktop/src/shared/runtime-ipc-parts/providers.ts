import type { ConnectionKindView, ConnectionView } from '../connection-views'
import type {
  AddedProviderConnection,
  AddProviderConnectionInput,
  UpdatedProviderConnection,
  UpdateProviderConnectionInput,
} from '../provider-connection-edit'
import type {
  ProviderLaunchChoices,
  ProviderModelReadInput,
  ResolveProviderLaunchInput,
  ResolvedProviderLaunch,
} from '../provider-launch'
import type { ProviderLimitSeen } from '../provider-limit'
import type { AuthState, ProviderCapabilities, ProviderSetup } from '@brobot2/runtime'
import type { ApiKeyCheck, KeptRulesFile, ProviderVersion } from '@brobot2/runtime/provider-module'
import type { Provider, ProviderConnection, ProviderDescriptor } from '@brobot2/shared'

/**
 * 🔒 **Where a provider's API key stands** — what the Providers screen draws. ⛔ Never the key.
 */
export interface ApiKeyStatus {
  readonly provider: Provider
  /** A key is saved for this provider. */
  readonly set: boolean
  /** When it was saved, or `null` when none is. */
  readonly setAt: number | null
  /**
   * The saved key can be used by API-key connections: it is set and this Mac can read it.
   * This does not choose or change a conversation's recorded connection or credential mode.
   */
  readonly inUse: boolean
  /** A key is saved but can't be used by an API-key connection; its reason is preserved. */
  readonly readState?: 'unreadable'
  readonly unreadableReason?: string
  /** The provider rejected this key on a turn since it was saved. Known only while the app runs. */
  readonly rejected?: true
  /**
   * The account this key belongs to can't pay: a turn on it, or a check, was refused for billing at
   * `at` (epoch ms). Absent when nothing on this key has been refused since it was saved, or a turn
   * or a check on it has worked since. Known only while the app runs.
   */
  readonly refusedForBilling?: {
    readonly at: number
    /**
     * Whether removing the key leaves a login this provider runs on here: Claude reads the Mac's own
     * login and has none on Windows; Codex has its own sign-in on either.
     */
    readonly aLoginRunsWithoutIt: boolean
  }
  /**
   * A check sends one one-token request after the provider's free model list, because that list is
   * answered even for a key whose account can't pay. Absent when the check spends nothing.
   */
  readonly aCheckSpendsAToken?: true
}

/**
 * 🔒 **What saving or removing a key answers**: where it stands now, and — never the key —
 * `refused` when it was not kept, words to act on; `notice` when it was, but a provider could not
 * be told everywhere yet (Codex profiles that are updated at their next start).
 */
export type ApiKeyChanged = ApiKeyStatus & {
  readonly refused?: string
  readonly notice?: string
}

/** Every provider's kept rules, file by file ({@link KeptRulesFile}). */
export type KeptRules = Readonly<Record<Provider, readonly KeptRulesFile[]>>

/** One rule of the list; `connectionId` when it is kept on that connection's server. */
export interface KeptRuleNamed {
  readonly provider: Provider
  readonly file: string
  readonly kept: string
  readonly connectionId?: string
}

/** What Remove did: the rule is gone from its file, or why it was not removed. */
export type KeptRuleRemoved = {
  /** An agent there started with the rule and is still at work: it can go on using it. */
  readonly stillAtWork?: true
} & (
  | { readonly removed: true }
  | {
      readonly removed: false
      readonly why: string
      /** The server gave no answer: the rule may be gone all the same. */
      readonly unanswered?: true
    }
)

/**
 * ⚑ **One reading of a provider's metered window** — the newest one this app has seen, whether or
 * not it is near a limit. ⚑ `window` is the provider's own word for it (Claude's `five_hour`,
 * Codex's *a 7-day window*); `usedPercent` 0–100; `resetsAt` and `at` epoch ms. A field the
 * provider has not said is `null`.
 */
export interface ProviderUsageReading {
  /** The emitting life's selected connection, absent on unattributed retained readings. */
  readonly connectionId?: string
  readonly window: string
  /** Core warning for this current reading; absent on older serialized readings. */
  readonly warning?: ProviderLimitSeen | null
  /** Core interpretation of the raw window; absent on older serialized readings. */
  readonly period?: {
    readonly word: string | null
    readonly durationMs: number | null
    readonly bucket: boolean
    readonly bucketName: string | null
  }
  readonly usedPercent: number | null
  readonly resetsAt: number | null
  /** When this app received it. */
  readonly at: number
  /**
   * Kept from before this app last started, and not yet shown to be the current sign-in's: no
   * conversation has reported usage since. It is shown with its age and raises no warning. The
   * provider's next reading settles it: it stays if it was read on the same sign-in, and goes if not.
   */
  readonly unconfirmed?: true
}

/**
 * ⚑ **F096 — a metered window a provider has reported, and when** — first and last, epoch ms.
 * ⚑ A record of which windows arrive, not of the account's figures: it stays when the readings are
 * forgotten at a login change, so it can say whether a window (Claude's `seven_day`) comes at all.
 */
export interface UsageWindowSeen {
  readonly window: string
  readonly first: number
  readonly last: number
}

/**
 * ⚑ **What the agent processes this app started for one provider use right now** — counted from
 * this app's own record of the processes it spawned, each with the processes it started in turn
 * (its tool commands). ⚑ `running` is how many conversations of that provider have a process;
 * `rssBytes` and `cpuPercent` are their sum, or `null` with a sentence when they could not be read.
 * ⚠️ `cpuPercent` is the system's own recent average for each process, so 100 is one full core.
 */
export type ProviderResources = {
  readonly running: number
  /** When it was measured, epoch ms. */
  readonly at: number
} & (
  | { readonly rssBytes: number; readonly cpuPercent: number }
  | { readonly rssBytes: null; readonly cpuPercent: null; readonly reason: string }
)

/**
 * ⚑ **A provider fact moved** — its `login` (a key saved or removed, a sign-in, a copy, or the
 * machine login found to have changed), or its `usage` (a new reading, or the readings forgotten
 * because what it runs on changed). ⚑ A window that draws them asks again:
 * {@link RuntimeBridge.checkProviderAuth}, {@link RuntimeBridge.providerUsage}.
 */
export interface ProvidersChangedMessage {
  /**
   * `key`: whether the saved key's account can pay moved ({@link ApiKeyStatus.refusedForBilling}).
   * `models`: what the provider's model lists show moved: a last pick, a hand-added model, a version.
   * `previous-account`: who is left on it moved ({@link KeptOnThePreviousAccount}).
   */
  readonly what: 'login' | 'usage' | 'key' | 'connections' | 'models' | 'previous-account'
  readonly provider: Provider
  /** The connections notice is for display details. Any readiness change is announced separately. */
  readonly metadataOnly?: true
}

/**
 * The conversations of one connection that only their background work keeps on the account its
 * login had before. Never empty: a connection with none is left out.
 */
export interface KeptOnThePreviousAccount {
  readonly connectionId: string
  readonly conversations: readonly string[]
}

/** A provider's program: its version, and whether it started the last time. */
export type ProviderProgramNow = ProviderVersion & {
  /** It did not, on this computer: the line for a person, and what it printed. */
  readonly didNotStart?: { readonly said: string; readonly printed?: string }
}

export interface ProgramToTry {
  readonly provider: Provider
  readonly connectionId?: string | undefined
}

export interface ProviderConfigFile {
  name: string
  path: string
  exists: boolean
  /** What this file is — worth saying whether or not it is there. */
  note: string
}

/** Where a session's provider config lives, and how that provider is configured at all. */
export interface ProviderConfigInfo {
  /** The isolated per-profile home. */
  home: string
  /** The environment variable the adapter pins that home to. */
  homeEnv: string
  /** How this provider takes configuration — file-based, or programmatic via the SDK. */
  model: string
  /** Where the credential lives when it is not one of `files`; null when it is one of them. */
  authNote: string | null
  /** The files worth reporting for this provider, each with its real state. */
  files: ProviderConfigFile[]
}

/**
 * Every provider's declared capabilities, keyed by provider (039).
 *
 * A MAP rather than one provider's answer, because the surface that needs it — the launcher — has
 * no session yet and changes provider live. Handing over the whole thing lets that surface answer
 * the select by *looking the provider up*, which is the one shape that does not require it to write
 * a provider's name down. The renderer is forbidden from writing one down; the gate is
 * `apps/desktop/test/provider-neutrality.test.ts`.
 *
 * It crosses as data rather than being imported, for the reason at the top of this file: the
 * renderer must not pull the provider adapters into its bundle. Every type here is erased at build
 * time — a value would not be.
 */
export type ProviderCapabilityMap = Record<Provider, ProviderCapabilities>

/**
 * Which profile's credential a question is about (098).
 *
 * The profile is optional and absent means the default, matching `createSession` — and it matters
 * that it is here at all: a credential belongs to a profile home, so "is Codex signed in?" is not a
 * question with one answer.
 */
export interface CheckProviderAuthInput extends ProviderProfileInput {
  connectionId?: string
  /** Explicit user gesture only; passive refreshes must omit this. */
  probe?: boolean
}

/** The result of a person's request to replace this install's profile sign-ins. */
export interface ProviderHomesReprovision {
  readonly replaced: number
  readonly pending: number
  readonly skipped: number
  readonly failed: number
  readonly profiles: readonly (
    | { readonly profileId: string; readonly state: 'replaced' | 'pending' }
    | {
        readonly profileId: string
        readonly state: 'skipped'
        readonly reason: 'not-the-program-login' | 'key-status-unavailable' | 'unchanged'
      }
    | {
        readonly profileId: string
        readonly state: 'failed'
        readonly reason: 'copy-failed' | 'restart-failed' | 'stop-failed'
      }
  )[]
}

export interface ProviderProfileInput {
  provider: Provider
  profileId?: string
}

/**
 * How a sign-in ended.
 *
 * `state` is re-asked of the provider rather than inferred from `success` — a flow can report itself
 * complete and still leave nothing usable behind, and the surface must show what is true rather than
 * what was attempted. `detail` is the provider's own diagnostic; ⚠️ **it is never a credential**, and
 * every producer of it is a sentence about the flow, not about the token.
 */
export interface ProviderSignInResult {
  /** Opaque completion words; success and state remain the actual sign-in result. */
  presentation?: { readonly message: string }
  success: boolean
  detail?: string
  state: AuthState
}

/** Provider facts and person intents, as the preload and the client both offer them. */
export interface ProviderBridge {
  providerLaunchChoices(input: ProviderModelReadInput): Promise<ProviderLaunchChoices>
  resolveProviderLaunch(input: ResolveProviderLaunchInput): Promise<ResolvedProviderLaunch>
  /** Registered descriptor facts in declaration order, without probing a provider. */
  providerCatalogue(): Promise<readonly ProviderDescriptor[]>
  /** Existing connection metadata only; no credential, home preparation or provider probe. */
  providerConnections(): Promise<readonly ProviderConnection[]>
  /** The kinds a provider offers, as data. */
  connectionKinds(provider: Provider): Promise<readonly ConnectionKindView[]>
  /**
   * The set-up connections, and an added one that lost its key, each with its kind. Status is only
   * what the door itself learned.
   */
  connectionViews(provider?: Provider): Promise<readonly ConnectionView[]>
  updateProviderConnection(input: UpdateProviderConnectionInput): Promise<UpdatedProviderConnection>
  addProviderConnection(input: AddProviderConnectionInput): Promise<AddedProviderConnection>
  addServerConnection(input: {
    provider: Provider
    name: string
    host: string
  }): Promise<ConnectionView>
  removeProviderConnection(input: { provider: Provider; connectionId: string }): Promise<void>
  /** Answers the hand-added models. */
  addHandAddedModel(input: { provider: Provider; model: string }): Promise<readonly string[]>
  /** Answers the hand-added models. */
  deleteHandAddedModel(input: { provider: Provider; model: string }): Promise<readonly string[]>
  /** 🔒 Where a provider's API key stands — never the key. */
  apiKeyStatus(input: { provider: Provider; connectionId?: string }): Promise<ApiKeyStatus>
  /**
   * 🔒 Keep a provider's API key, replacing any before it; answers where it stands now, and
   * `refused` — words to act on, never the key — when it was not kept.
   */
  setApiKey(input: {
    provider: Provider
    key: string
    connectionId?: string
  }): Promise<ApiKeyChanged>
  /** 🔒 Stop using a provider's API key; answers where it stands now. */
  removeApiKey(input: { provider: Provider; connectionId?: string }): Promise<ApiKeyChanged>
  /** Asks the provider whether it accepts the key that is set. */
  checkApiKey(input: { provider: Provider; connectionId?: string }): Promise<ApiKeyCheck>
  /**
   * ⚑ Each provider's program as this install bundles it ({@link ProviderVersion}). `tryStarting`
   * starts one first, for a person's Check again.
   */
  providerVersions(
    tryStarting?: ProgramToTry,
  ): Promise<Readonly<Record<Provider, ProviderProgramNow>>>
  /**
   * How a person puts each provider's own login on this computer: its tool, the installer and
   * sign-in command for this platform, and which platform that is. `null` for a provider that signs
   * in inside this app and needs nothing installed.
   */
  providerSetup(): Promise<Readonly<Record<Provider, ProviderSetup | null>>>
  /**
   * ⚑ Each provider's newest usage reading per metered window ({@link ProviderUsageReading}); an
   * empty list is no reading yet. ⚑ {@link onProvidersChanged} says when a new one lands.
   */
  providerUsage(): Promise<Readonly<Record<Provider, readonly ProviderUsageReading[]>>>
  /** Who is left on a previous account; {@link onProvidersChanged} says when that moves. */
  keptOnThePreviousAccount(): Promise<readonly KeptOnThePreviousAccount[]>
  /**
   * Moves them to the account in use now, which ends their background work; each is told. Answers
   * how many moved.
   */
  moveToTheCurrentAccount(input: { readonly connectionId: string }): Promise<number>
  /**
   * Measured when asked, no more often than every five seconds (a sooner ask gets the last
   * answer); nothing is measured while nobody asks.
   */
  providerResources(): Promise<Readonly<Record<Provider, ProviderResources>>>
  /**
   * ⚑ A provider's login or usage moved ({@link ProvidersChangedMessage}). Returns the
   * unsubscribe.
   */
  onProvidersChanged(listener: (message: ProvidersChangedMessage) => void): () => void
  /**
   * Whether a profile's credential can still run a turn, asked of its connection or provider
   * program, not inferred from an error sentence.
   */
  checkProviderAuth(input: CheckProviderAuthInput): Promise<AuthState>
  /** Re-copy this install’s profile homes, preserving keys and running tasks; reopen idle sessions. */
  reprovisionProviderHomes(input: {
    provider: Provider
    statusOnly?: boolean
  }): Promise<ProviderHomesReprovision>
  /** Withdraw an in-flight sign-in. Safe when there is none. */
  cancelProviderSignIn(input: ProviderProfileInput): Promise<void>
}
