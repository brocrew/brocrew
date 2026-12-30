import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { AuthState } from '@brobot2/runtime'
import type { ProviderProgram } from '@brobot2/runtime/provider-module'
import type { ModelAndEffort, ModelList } from './model-choice-contracts'

/** A model read names configuration without invoking a credential gesture. */
export interface ProviderModelReadInput {
  readonly provider: Provider
  readonly profileId?: string
  readonly connectionId?: string
}

/** A connection that is set up. The host says which kind it is of and where it stands now. */
export type OfferedConnection = ProviderConnection & {
  readonly kind: string
  readonly auth?: AuthState
  /** When its key was saved; none for one that takes no key. */
  readonly keySavedAt?: number
}

export interface ProviderLaunchChoices {
  readonly list: ModelList
  /** The sign-in answer readiness was judged on; the window keeps it for every surface. */
  readonly auth: AuthState
  readonly connections?: readonly OfferedConnection[]
  /** A server is still waiting for its first answer, so it is not offered yet. */
  readonly settingUpServer?: boolean
  /** No model picked yet, even on another provider or a removed connection. */
  readonly beforeFirstPick?: boolean
  /** Choices for an existing conversation on the connection this reading names. */
  readonly conversationConnections?: readonly OfferedConnection[]
  readonly defaultConnectionId?: string
  /** Settled knowledge; null is unknown readiness, not an outstanding read. */
  readonly ready: boolean | null
  readonly reason?: string
  readonly defaultModel: ModelAndEffort | null
  readonly defaultModelToSend: ModelAndEffort | null
}

/** It runs on a server that could not be reached. */
export const serverNotReached = (auth: AuthState): boolean =>
  auth.state === 'unknown' && auth.server !== undefined

/** Whether a provider can start, from its sign-in answer and whether its list answered. */
export function launchStanding(
  auth: AuthState,
  notAsked: ModelList['notAsked'],
  program?: Pick<ProviderProgram, 'standing'> | null,
): Pick<ProviderLaunchChoices, 'ready' | 'reason'> {
  const setupRequired = notAsked?.reason === 'refused' && notAsked.setupRequired === true
  // A server that could not be reached cannot start, whatever list it gave before.
  const unreached = serverNotReached(auth)
  const ready =
    program?.standing === 'missing' ||
    auth.state === 'absent' ||
    auth.state === 'stale' ||
    setupRequired
      ? false
      : !unreached && (auth.state === 'usable' || notAsked === null)
        ? true
        : null
  const reason =
    ready === true
      ? undefined
      : auth.state === 'absent' || auth.state === 'stale' || unreached
        ? auth.reason
        : notAsked?.reason === 'refused'
          ? notAsked.detail
          : auth.state === 'unknown'
            ? auth.reason
            : undefined
  return { ready, ...(reason === undefined ? {} : { reason }) }
}

export interface ResolveProviderLaunchInput {
  readonly profileId?: string
  readonly askedProvider: Provider | null
  readonly askedConnectionId?: string
  readonly providers: readonly {
    readonly provider: Provider
    readonly ready: boolean | null
    readonly program?: Pick<ProviderProgram, 'standing'> | null
    /** Whether a person set something up on it, which may have stopped working since. */
    readonly setUp?: boolean
    /** When the last key was saved on it. */
    readonly keySavedAt?: number
  }[]
}

export interface ResolvedProviderLaunch {
  readonly connectionId?: string
  readonly provider: Provider
  readonly pickerProvider: Provider | null
  readonly readiness: readonly { readonly provider: Provider; readonly ready: boolean | null }[]
}

export type ProviderReadiness =
  | { readonly state: 'pending' }
  | { readonly state: 'settled'; readonly ready: boolean | null; readonly reason: string | null }
