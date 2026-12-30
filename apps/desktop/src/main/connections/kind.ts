import type { ApiKeyCheck, ProviderSignIn } from '@brobot2/runtime/provider-module'
import type { ProviderConnection, Provider } from '@brobot2/shared'
import type { KindField } from '../../shared/connection-views'

/** All a kind piece is given about the connection it works for. */
interface OwnedConnection {
  /** Absent for a launch no connection was recorded for. */
  readonly record?: ProviderConnection
  readonly folder: string
  /** Makes the folder ready when a kind needs it before preparing its sign-in. */
  prepareFolder?(): Promise<string>
  /** This connection's own secret, and no other's. */
  secret(): string | null | Promise<string | null>
}

/** One kind of connection a provider offers. `Start` is what its program is started with. */
export interface ConnectionKind<Start> {
  readonly id: string
  readonly provider: Provider
  readonly label: string
  readonly fields: readonly KindField[]
  /** A line under the form that adds one. */
  readonly note?: string
  /** A link its add form offers beside the note. */
  readonly help?: { readonly label: string; readonly url: string }
  /** Its keys are for any company's endpoint, so what a check costs is not known here. */
  readonly checkCostUnsaid?: true
  /** Its connections run on an SSH host, not on this Mac. */
  readonly onAServer?: true
  /** Parses the kind's public baseUrl field when it adds or edits a model endpoint. */
  readonly modelUrl?: (value: string) => string
  prepare(connection: OwnedConnection): Promise<Start>
  signIn?(connection: OwnedConnection, signal?: AbortSignal): Promise<ProviderSignIn>
}

/** What a provider's key kind answers with no connection at hand. */
export interface KeyPolicy {
  /** Asks the provider whether it takes a key. */
  check(key: string, fetchFor?: typeof fetch): Promise<ApiKeyCheck>
  /** Whether a login here still runs the provider once its saved key is removed. */
  loginRunsWithoutAKey(platform?: NodeJS.Platform, readLogin?: () => string | null): boolean
}
