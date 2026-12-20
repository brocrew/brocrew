import { withManagedPluginAttachments, type AgentRuntime } from '@brobot2/runtime'
import type { ProviderConnection } from '@brobot2/shared'
import { agentCalling } from '../plugins/agent-calling'
import { AGENT_TOOL_SERVER } from './agent-tools'
import type { RuntimeHostDeps } from './host-dependencies'
import { externalMcpContext } from './host-split/server-requests'

/** Attaches the calling conversation to each fresh or resumed plugin runtime. */
export function runtimePluginAttachments(
  readDeps: () => Pick<RuntimeHostDeps, 'pluginAttachments' | 'store'>,
  nameByItsWork: (conversation: string) => string,
) {
  return (
    runtime: AgentRuntime,
    connection: ProviderConnection,
    profileId: string | null,
    conversation: string,
  ): AgentRuntime => {
    const deps = readDeps()
    if (!deps.pluginAttachments) return runtime
    try {
      return withManagedPluginAttachments(
        runtime,
        deps.pluginAttachments.agent(
          [
            AGENT_TOOL_SERVER,
            ...(externalMcpContext(
              deps.store,
              connection.provider,
              profileId,
            ).externalMcp?.servers.map((one) => one.name) ?? []),
          ],
          {
            conversation,
            label: nameByItsWork(conversation),
            agent: agentCalling(deps.store, profileId),
          },
        ),
      )
    } catch {
      return runtime
    }
  }
}
