import type { RuntimeEvent } from '@brobot2/runtime'
import { providerRecord, type Provider } from '@brobot2/shared'
import type { KeptRules } from '../../shared/runtime-ipc'
import { readPluginInstructions, type PluginInstructionSource } from '../plugins/instructions'
import { pluginNamespace } from '../plugins/tool-broker'
import { providerDefinitions } from '../providers/index'
import { AGENT_TOOL_SERVER } from './agent-tools'

type Asked = Extract<RuntimeEvent, { type: 'permission_request' }>
type GrantRule = NonNullable<NonNullable<Asked['scope']['grants']>['allow_always']>[number]
type KeptRule = KeptRules[Provider][number]['rules'][number]['rule']

/**
 * A server's tool as a person reads it: "Speak, with ElevenLabs". A plugin goes by the name it is
 * listed under, any other server by the name it was given. `undefined` for what is no server's tool.
 */
function serverToolWords(provider: Provider, plugins: PluginInstructionSource | undefined) {
  const { splitToolName } = providerDefinitions[provider].transcripts
  const listed = readPluginInstructions(plugins) ?? []
  const nameOf = (server: string): string =>
    server === AGENT_TOOL_SERVER
      ? 'BroCrew'
      : (listed.find(({ id }) => pluginNamespace(id) === server)?.name ?? server)
  return (name: string, server?: string): string | undefined => {
    const called = server === undefined ? splitToolName?.(name) : { server, tool: name }
    if (!called) return undefined
    const tool = called.tool === '*' ? 'every tool' : called.tool.replace(/[-_]+/g, ' ').trim()
    if (tool === '') return undefined
    return `${tool.charAt(0).toUpperCase()}${tool.slice(1)}, with ${nameOf(called.server)}`
  }
}

/** The rule with its tool's words beside it; what the rule says to the provider stays as it is. */
function ruleInWords<R extends GrantRule | KeptRule>(
  rule: R,
  words: ReturnType<typeof serverToolWords>,
): R {
  if (rule.kind !== 'tool' || rule.content !== undefined) return rule
  const said = words(rule.tool, rule.server)
  return said === undefined ? rule : { ...rule, said }
}

/** A question about a server's tool, with the tool's words for its title and for what its answers cover. */
export function askedInWords(
  provider: Provider,
  event: RuntimeEvent,
  plugins: PluginInstructionSource | undefined,
): RuntimeEvent {
  if (event.type !== 'permission_request') return event
  const { action, asks, mcpToolCall, scope } = event
  // A question about reaching a host is named by the command that wants to, which is no tool.
  if (mcpToolCall === undefined && (asks !== undefined || scope.networkHosts.length > 0))
    return event
  const words = serverToolWords(provider, plugins)
  const toolSaid = mcpToolCall ? words(mcpToolCall.tool, mcpToolCall.server) : words(action)
  if (toolSaid === undefined) return event
  const { grants } = scope
  if (grants === undefined) return { ...event, toolSaid }
  const inWords = (rules: readonly GrantRule[]) => rules.map((rule) => ruleInWords(rule, words))
  return {
    ...event,
    toolSaid,
    scope: {
      ...scope,
      grants: {
        ...grants,
        ...(grants.allow_for_session && { allow_for_session: inWords(grants.allow_for_session) }),
        ...(grants.allow_all_for_session && {
          allow_all_for_session: inWords(grants.allow_all_for_session),
        }),
        ...(grants.allow_always && { allow_always: inWords(grants.allow_always) }),
      },
    },
  }
}

/** The kept rules, each server's tool with the same words as the question that kept it. */
export function keptInWords(
  kept: KeptRules,
  plugins: PluginInstructionSource | undefined,
): KeptRules {
  return providerRecord((provider) => {
    const words = serverToolWords(provider, plugins)
    return kept[provider].map((file) => ({
      ...file,
      rules: file.rules.map((one) => ({ ...one, rule: ruleInWords(one.rule, words) })),
    }))
  })
}
