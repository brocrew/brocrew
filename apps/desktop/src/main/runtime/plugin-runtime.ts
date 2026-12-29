import { withManagedPluginAttachments, type AgentRuntime } from '@brobot2/runtime'
import type { ProviderConnection } from '@brobot2/shared'
import { agentCalling } from '../plugins/agent-calling'
import { pluginToolNotes } from '../plugins/tool-notes'
import { providerDefinitions } from '../providers/index'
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
      const source = deps.pluginAttachments.agent(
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
      )
      const notesOf = pluginToolNotes()
      const { splitToolName } = providerDefinitions[connection.provider].transcripts
      return withManagedPluginAttachments(runtime, {
        ...source,
        async wantsTo({ mcpToolCall, action }, servers) {
          const called = mcpToolCall ?? splitToolName?.(action)
          const route = servers.find(({ name }) => name === called?.server)
          if (!called || !route) return undefined
          return (await notesOf({ url: route.url, bearer: route.capability })).get(called.tool)
            ?.wantsTo
        },
      })
    } catch {
      return runtime
    }
  }
}
