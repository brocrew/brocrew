import type { AgentToolset } from '../../src/agent-tools'
import { ClaudeRuntime } from '../../src/claude/claude-runtime'
import { OpencodeRuntime } from '../../src/opencode/runtime'
import { CodexRuntime } from '../../src/codex/runtime-parts/codex-runtime-class'
import { openOwnTools } from '../../src/remote/tools'
import type { AgentRuntime, SessionHandle } from '../../src/runtime'

// A test file that builds a provider's runtime itself, with no host, imports this file. A host
// gives each toolset the route to its tools. Here a toolset given with no route gains one to the
// endpoint a conversation owns on the app's machine, kept for as long as the session it opens.

async function withARoute<O extends { agentTools?: AgentToolset }>(
  options: O,
  open: (given: O) => Promise<SessionHandle>,
): Promise<SessionHandle> {
  const tools = options.agentTools
  const own = tools?.atHost === undefined ? openOwnTools(tools) : undefined
  if (tools === undefined || own === undefined) return open(options)
  const atHost: AgentToolset['atHost'] = async (check) => {
    own.check = check
    return (await own.route()).url
  }
  try {
    const handle = await open({ ...options, agentTools: { ...tools, atHost } })
    const close = handle.close.bind(handle)
    handle.close = () => close().finally(() => own.dispose())
    return handle
  } catch (error) {
    own.dispose()
    throw error
  }
}

function givenARoute(runtime: Pick<AgentRuntime, 'start' | 'resume'>): void {
  const { start, resume } = runtime
  runtime.start = function (this: AgentRuntime, opts) {
    return withARoute(opts, (given) => start.call(this, given))
  }
  runtime.resume = function (this: AgentRuntime, ref, options) {
    return withARoute(options, (given) => resume.call(this, ref, given))
  }
}

givenARoute(ClaudeRuntime.prototype)
givenARoute(CodexRuntime.prototype)
givenARoute(OpencodeRuntime.prototype)
