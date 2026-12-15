import type { Provider } from '@brobot2/shared'
import type { ModelAndEffort } from '../../src/shared/model-choice-contracts'
import type { RuntimeHost } from '../../src/main/runtime/runtime-host'

/** What the host is told after a person launched a conversation on this pair. */
export function aPersonLaunched(
  host: Pick<RuntimeHost, 'afterALaunch'>,
  provider: Provider,
  profileId: string,
  pair: ModelAndEffort,
  connectionId?: string,
): Promise<void> {
  return host.afterALaunch(
    { aPersonIsBehindIt: true },
    {
      kind: 'conversation',
      asked: { model: pair.model },
      started: {
        provider,
        profileId,
        ...(connectionId === undefined ? {} : { connectionId }),
        settings: { model: pair.model, reasoningEffort: pair.effort },
      },
    },
  )
}
