<<<<<<< 22b090dd187313cabf0af2ca11f90b2d15a3ca12
import type { Provider } from '@brobot2/shared'
=======
import type { Provider, ProviderConnection } from '@brobot2/shared'
>>>>>>> 05db785730d7440443a8fa75df7fe8aca15feff8
import type { AuthState } from '@brobot2/runtime'
import type { ProviderProgram } from '@brobot2/runtime/provider-module'
import type { ModelAndEffort, ModelList } from './model-choice-contracts'

/** A model read names configuration without invoking a credential gesture. */
export interface ProviderModelReadInput {
  readonly provider: Provider
  readonly profileId?: string
  readonly connectionId?: string
}

/** A connection that is set up. The host says where it stands now. */
export type OfferedConnection = ProviderConnection & { readonly auth?: AuthState }

export interface ProviderLaunchChoices {
  readonly list: ModelList
<<<<<<< 22b090dd187313cabf0af2ca11f90b2d15a3ca12
  /** The sign-in answer readiness was judged on; the window keeps it for every surface. */
  readonly auth: AuthState
=======
  readonly connections?: readonly OfferedConnection[]
  readonly defaultConnectionId?: string
>>>>>>> 05db785730d7440443a8fa75df7fe8aca15feff8
  /** Settled knowledge; null is unknown readiness, not an outstanding read. */
  readonly ready: boolean | null
  readonly reason?: string
  readonly defaultModel: ModelAndEffort | null
  readonly defaultModelToSend: ModelAndEffort | null
}

/** Whether a provider can start, from its sign-in answer and whether its list answered. */
export function launchStanding(
  auth: AuthState,
  notAsked: ModelList['notAsked'],
  program?: Pick<ProviderProgram, 'standing'> | null,
): Pick<ProviderLaunchChoices, 'ready' | 'reason'> {
  const setupRequired = notAsked?.reason === 'refused' && notAsked.setupRequired === true
  const ready =
    program?.standing === 'missing' ||
    auth.state === 'absent' ||
    auth.state === 'stale' ||
    setupRequired
      ? false
      : auth.state === 'usable' || notAsked === null
        ? true
        : null
  const reason =
    ready === true
      ? undefined
      : auth.state === 'absent' || auth.state === 'stale'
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
