import type { Provider } from '@brobot2/shared'
import type { AuthState } from '@brobot2/runtime'
import type { ProviderProgram } from '@brobot2/runtime/provider-module'
import type { ModelAndEffort, ModelList } from './model-choice-contracts'

export interface ProviderLaunchChoices {
  readonly list: ModelList
  /** The sign-in answer readiness was judged on; the window keeps it for every surface. */
  readonly auth: AuthState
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
  readonly providers: readonly {
    readonly provider: Provider
    readonly ready: boolean | null
    readonly program?: Pick<ProviderProgram, 'standing'> | null
  }[]
}

export interface ResolvedProviderLaunch {
  readonly provider: Provider
  readonly pickerProvider: Provider | null
  readonly readiness: readonly { readonly provider: Provider; readonly ready: boolean | null }[]
}

export type ProviderReadiness =
  | { readonly state: 'pending' }
  | { readonly state: 'settled'; readonly ready: boolean | null; readonly reason: string | null }
