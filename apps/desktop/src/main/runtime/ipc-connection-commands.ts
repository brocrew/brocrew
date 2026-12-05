import type { RuntimeCommand, RuntimeCommandResult } from '../../shared/runtime-ipc'
import { DEFAULT_PROFILE_ID } from '../profiles'
import type { RuntimeEventSink, RuntimeHost } from './runtime-host'
import { requireAPerson } from './ipc-doors'

type ConnectionCommand = Extract<
  RuntimeCommand,
  {
    kind:
      | 'checkProviderAuth'
      | 'reprovisionProviderAuth'
      | 'signInProvider'
      | 'providerLaunchChoices'
      | 'modelList'
      | 'apiKeyStatus'
      | 'setApiKey'
      | 'removeApiKey'
      | 'checkApiKey'
      | 'addProviderConnection'
      | 'removeProviderConnection'
      | 'connectionKinds'
      | 'connectionViews'
  }
>
type Answer<K extends ConnectionCommand['kind']> =
  RuntimeCommandResult<K> | Promise<RuntimeCommandResult<K>>

/** The commands that name one of a provider's connections, or may. */
export async function executeConnectionCommand(
  host: RuntimeHost,
  sink: RuntimeEventSink,
  command: ConnectionCommand,
): Promise<unknown> {
  switch (command.kind) {
    // What a screen draws a connection from: its kind as data, and the ones set up.
    case 'connectionKinds':
      return (host.connectionReads()?.kinds(command.provider) ??
        []) satisfies Answer<'connectionKinds'>
    case 'connectionViews':
      return (host.connectionReads()?.list(command.provider) ??
        []) satisfies Answer<'connectionViews'>
    case 'apiKeyStatus':
      // ⚑ Ungated, `capabilities`' reason: where a key stands is not the key, and a surface
      // deciding what to offer asks it before anything is started.
      return (await host.apiKeyStatus(
        command.provider,
        command.connectionId,
      )) satisfies Answer<'apiKeyStatus'>
    case 'setApiKey':
      return host.setApiKey(
        command.provider,
        command.key,
        command.connectionId,
      ) satisfies Answer<'setApiKey'>
    case 'removeApiKey':
      return host.removeApiKey(
        command.provider,
        command.connectionId,
      ) satisfies Answer<'removeApiKey'>
    case 'checkApiKey':
      return host.checkApiKey(
        command.provider,
        command.connectionId,
      ) satisfies Answer<'checkApiKey'>
    case 'addProviderConnection':
      return host.addProviderConnection(command) satisfies Answer<'addProviderConnection'>
    case 'removeProviderConnection':
      return host.removeProviderConnection(command) satisfies Answer<'removeProviderConnection'>
    // 098. The profile defaults HERE rather than in the host, so that every credential path resolves
    // "which profile" in one place — the same rule `createSession` follows.
    case 'checkProviderAuth':
      return (await (command.connectionId === undefined
        ? host.checkProviderAuth(
            command.provider,
            command.profileId ?? DEFAULT_PROFILE_ID,
            command.probe,
          )
        : host.checkProviderAuth(
            command.provider,
            command.profileId ?? DEFAULT_PROFILE_ID,
            command.probe,
            command.connectionId,
          ))) satisfies Answer<'checkProviderAuth'>
    case 'reprovisionProviderAuth':
      return (await (command.connectionId === undefined
        ? host.reprovisionProviderAuth(command.provider, command.profileId ?? DEFAULT_PROFILE_ID)
        : host.reprovisionProviderAuth(
            command.provider,
            command.profileId ?? DEFAULT_PROFILE_ID,
            undefined,
            undefined,
            command.connectionId,
          ))) satisfies Answer<'reprovisionProviderAuth'>
    case 'signInProvider':
      return (await (command.connectionId === undefined
        ? host.signInProvider(command.provider, command.profileId ?? DEFAULT_PROFILE_ID)
        : host.signInProvider(
            command.provider,
            command.profileId ?? DEFAULT_PROFILE_ID,
            command.connectionId,
          ))) satisfies Answer<'signInProvider'>
    case 'providerLaunchChoices':
      requireAPerson(sink, command.kind)
      return (
        command.connectionId === undefined
          ? host.providerLaunchChoices(command.provider, command.profileId ?? DEFAULT_PROFILE_ID)
          : host.providerLaunchChoices(
              command.provider,
              command.profileId ?? DEFAULT_PROFILE_ID,
              command.connectionId,
            )
      ) satisfies Answer<'providerLaunchChoices'>
    case 'modelList':
      // ⚑ **D-042 · gated like `agentModelAndEffort`**: the list carries a person's own models and
      // last pick. ⚑ The profile defaults HERE, the credential gestures' rule: every path that
      // resolves "which profile" does it in one place (257 §2).
      requireAPerson(sink, command.kind)
      return (
        command.connectionId === undefined
          ? host.modelList(command.provider, command.profileId ?? DEFAULT_PROFILE_ID)
          : host.modelList(
              command.provider,
              command.profileId ?? DEFAULT_PROFILE_ID,
              command.connectionId,
            )
      ) satisfies Answer<'modelList'>
  }
}
