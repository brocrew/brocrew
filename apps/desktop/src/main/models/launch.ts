import { DEFAULT_CONVERSATION_PROVIDER, type Provider } from '@brobot2/shared'
import type { AuthState } from '@brobot2/runtime'
import type { ModelAndEffort, ModelList } from '../../shared/model-choice-contracts'
import type { ProviderProgram } from '../../shared/runtime-ipc'
import { sameModel } from '../../shared/model-choice'
import {
  launchStanding,
  type ProviderLaunchChoices,
  type ResolveProviderLaunchInput,
  type ResolvedProviderLaunch,
} from '../../shared/provider-launch'

/** Resolve existing launch choices without treating a refused catalogue as an empty answer. */
export function providerLaunchChoices(
  list: ModelList,
  auth: AuthState,
  program?: Pick<ProviderProgram, 'standing'> | null,
): ProviderLaunchChoices {
  const row = list.models.find((model) => model.isDefault)
  const fallback: ModelAndEffort | null =
    row === undefined ? null : { model: row.id, effort: row.defaultEffort ?? null }
  const start = list.lastPicked ?? list.startsOn ?? fallback
  const last = list.lastPicked
  const startsOn = list.startsOn
  return {
    list,
    auth,
    ...launchStanding(auth, list.notAsked, program),
    defaultModel: start === null ? null : { model: start.model, effort: start.effort },
    defaultModelToSend:
      last === null ||
      (startsOn !== null &&
        sameModel(startsOn.model, last.model) &&
        startsOn.effort === last.effort)
        ? null
        : last,
  }
}

/** Select from already supplied facts only; no provider read is started by this operation. */
export function resolveProviderLaunch(
  input: ResolveProviderLaunchInput,
  identityProvider: Provider | null,
): ResolvedProviderLaunch {
  const preferred = input.askedProvider ?? identityProvider ?? DEFAULT_CONVERSATION_PROVIDER
  const readiness = input.providers.map(({ provider, ready, program }) => ({
    provider,
    ready: program?.standing === 'missing' ? false : ready,
  }))
  const standing = (provider: Provider) => readiness.find((one) => one.provider === provider)?.ready
  const first =
    readiness.find((one) => one.ready === true)?.provider ??
    // One that could not be checked is set up, which the preferred one is known not to be.
    (standing(preferred) === false
      ? readiness.find((one) => one.ready === null)?.provider
      : undefined) ??
    null
  const isReady = (provider: Provider): boolean => standing(provider) === true
  const selected = input.askedConnectionId !== undefined && input.askedProvider !== null
  return {
    readiness,
    provider: selected ? preferred : isReady(preferred) ? preferred : (first ?? preferred),
    pickerProvider:
      selected || (input.askedProvider !== null && isReady(input.askedProvider))
        ? input.askedProvider
        : first,
    ...(selected ? { connectionId: input.askedConnectionId } : {}),
  }
}
