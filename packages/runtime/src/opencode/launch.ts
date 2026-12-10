import { randomUUID } from 'node:crypto'
import { mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AgentMcpDispatch } from '../agent-mcp-server'
import type { AgentToolset } from '../agent-tools'
import { openAgentMcpHttp } from '../agent-mcp-http'
import { buildChildEnv } from '../internal/child-env'
import { SpawnStdioTransport, type StdioTransport } from '../internal/stdio-transport'
import { managedPluginHttpServers } from '../managed-plugin-mcp'
import type { ProviderRuntimeContext } from '../runtime'
import { endpointModels, type EndpointModel } from './models'
import type { OpencodeStart } from './start'

export interface OpencodeLaunch {
  readonly program: string
  readonly cwd: string
  readonly env: NodeJS.ProcessEnv
}

/** The ACP child behind an interface, so tests can script it. */
export type OpencodeTransportFactory = (launch: OpencodeLaunch) => StdioTransport

/**
 * `opencode acp` speaks line-framed JSON-RPC, so it takes the transport that already owns a
 * child, its descendants and their exit: `acp` runs its server as a child of its own.
 */
export const spawnOpencodeAcp: OpencodeTransportFactory = ({ program, cwd, env }) =>
  new SpawnStdioTransport(program, ['acp'], { cwd, env, name: 'opencode acp', jsonrpc: true })

/**
 * The connection is OpenCode's only source, under an id of this app's own: no saved account and
 * no key in the person's environment names it, so none can take its place.
 */
const PROVIDER_ID = 'brocrew'

/** A key in the person's environment would otherwise switch that provider's models on. */
const ONLY_THE_CONNECTION = [
  { action: 'provider.use', resource: '*', effect: 'deny' },
  { action: 'provider.use', resource: PROVIDER_ID, effect: 'allow' },
]

/** An endpoint's model id as OpenCode addresses it. */
export const opencodeModel = (model: string): string => `${PROVIDER_ID}/${model}`

/** OpenCode's address of a model, as the endpoint's own id; null for another source's. */
export function endpointModelOf(value: string): string | null {
  return value.startsWith(`${PROVIDER_ID}/`) ? value.slice(PROVIDER_ID.length + 1) : null
}

function connectionProvider(start: OpencodeStart, models: readonly EndpointModel[]) {
  return {
    name: 'OpenCode',
    package: '@opencode/ai/providers/openai-compatible',
    settings: { baseURL: start.baseUrl, apiKey: start.apiKey ?? '' },
    models: Object.fromEntries(
      models.map((model) => [
        model.id,
        {
          name: model.id,
          capabilities: { tools: true, input: ['text'], output: ['text'] },
          ...(model.context !== undefined && { limit: { context: model.context } }),
        },
      ]),
    ),
  }
}

type Rule = { action: string; resource: '*'; effect: 'ask' }

/**
 * OpenCode allows everything unless told to ask. These are asked in both approval modes, so a
 * mode can change without a relaunch; the session answers what needs no card itself. Of BroCrew's
 * own tools only those that can reach past this app are asked about, as for the other providers.
 */
function askRules(mcpServers: readonly string[], agentTools: AgentToolset | undefined): Rule[] {
  const reaching = (agentTools?.tools ?? [])
    .filter(
      (tool) =>
        tool.beyondItsRails !== 'nothing-its-rails-do-not-cover' ||
        tool.beyondItsRailsWhen !== undefined,
    )
    .map((tool) => `${agentTools!.server}_${tool.name}`)
  return ['edit', 'shell', 'webfetch', ...mcpServers.map((name) => `${name}_*`), ...reaching].map(
    (action) => ({ action, resource: '*', effect: 'ask' }),
  )
}

export interface PreparedLaunch {
  readonly launch: Omit<OpencodeLaunch, 'program'>
  /** Every MCP server declared to the child, BroCrew's first when it has one. */
  readonly mcpServers: readonly string[]
  /** The model a conversation that names none runs on: the endpoint's first. */
  readonly defaultModel: string
  /** The profile's memory folder, as written and as the file system resolves it. */
  readonly memoryFolders: readonly string[]
  close(): Promise<void>
}

/** Make the private folders, serve BroCrew's tools, and write down what the child is told. */
export async function prepareLaunch(
  start: OpencodeStart,
  context: ProviderRuntimeContext & { systemHint?: string },
  cwd: string,
  dispatch: AgentMcpDispatch,
): Promise<PreparedLaunch> {
  const listed = await endpointModels(start, context.signal)
  const defaultModel = listed[0]!.id
  const asked = context.model ?? defaultModel
  // A named model the list leaves out, such as an alias, is still the one that was asked for.
  const models = listed.some((model) => model.id === asked) ? listed : [...listed, { id: asked }]
  const home = context.providerHome
  const folders = {
    XDG_CONFIG_HOME: join(home, 'config'),
    XDG_DATA_HOME: join(home, 'data'),
    XDG_STATE_HOME: join(home, 'state'),
    XDG_CACHE_HOME: join(home, 'cache'),
  }
  await Promise.all(Object.values(folders).map((folder) => mkdir(folder, { recursive: true })))

  let instructions: string | undefined
  if (context.systemHint) {
    await mkdir(join(home, 'instructions'), { recursive: true })
    instructions = join(home, 'instructions', `${randomUUID()}.md`)
    await writeFile(instructions, context.systemHint, { mode: 0o600 })
  }

  const agentTools = context.agentTools && (await openAgentMcpHttp(context.agentTools, dispatch))
  // Direct tools: in OpenCode's default "Code Mode" a model has to write code to reach them.
  const remote = (url: string, headers?: Record<string, string>) => ({
    type: 'remote',
    url,
    oauth: false,
    codemode: false,
    ...(headers && { headers }),
  })
  const others = Object.fromEntries([
    ...(context.externalMcp?.servers ?? []).map((server) => [server.name, remote(server.url)]),
    ...Object.entries(managedPluginHttpServers(context.managedPluginMcp)).map(([name, server]) => [
      name,
      remote(server.url, server.headers),
    ]),
  ]) as Record<string, ReturnType<typeof remote>>
  const servers = {
    ...(agentTools && { [agentTools.launch.name]: remote(agentTools.launch.url) }),
    ...others,
  }
  const skills = [context.sharedSkillsRoot, context.builtInSkills?.root].filter(
    (folder) => folder !== undefined,
  )

  const config = {
    model: opencodeModel(asked),
    update: 'disable',
    share: 'disabled',
    providers: { [PROVIDER_ID]: connectionProvider(start, models) },
    policies: ONLY_THE_CONNECTION,
    permissions: askRules(Object.keys(others), context.agentTools),
    mcp: { servers },
    ...(instructions && { instructions: [instructions] }),
    ...(skills.length > 0 && { skills }),
  }

  return {
    launch: {
      cwd,
      env: buildChildEnv({
        ...folders,
        OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
        // BroCrew composes the instructions; OpenCode would otherwise add CLAUDE.md files.
        OPENCODE_DISABLE_CLAUDE_CODE_PROMPT: '1',
      }),
    },
    mcpServers: Object.keys(servers),
    defaultModel,
    memoryFolders: [home, await realpath(home)].map((folder) => join(folder, 'memory')),
    async close() {
      await agentTools?.close()
      if (instructions) await rm(instructions, { force: true })
    },
  }
}
