import type { Provider } from '@brobot2/shared'
import type { RuntimeEventSink, RuntimeHost } from '../../src/main/runtime/runtime-host'

export function fakeLaunchChoice(
  provider: Provider,
  profileId: string,
  connectionId = `${provider}:sign-in`,
) {
  return { provider, profileId, connectionId, model: `fake-${provider}-a` }
}

export function openPersonSession(
  host: RuntimeHost,
  window: RuntimeEventSink,
  cwd: string,
  profileId: string,
  provider: Provider = 'codex',
) {
  return host.createSession(
    { ...fakeLaunchChoice(provider, profileId), cwd, approvalMode: 'ask' },
    window,
  )
}
