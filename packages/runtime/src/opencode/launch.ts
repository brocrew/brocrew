import { randomUUID } from 'node:crypto'
import { mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { routeAtHost, type HostedToolCheck } from '../agent-tools'
import { agentGitHubEnv, buildChildEnv } from '../internal/child-env'
import { SpawnStdioTransport, type StdioTransport } from '../internal/stdio-transport'
import { managedPluginHttpServers } from '../managed-plugin-mcp'
import { StartRefused, type ProviderRuntimeContext } from '../runtime'
import { CANT_USE_TOOLS, tooLittleContext } from './model-failure'
import { ollamaContexts, unusableModels, type ModelContext } from './model-limits'
import { endpointModels, type EndpointModel, serviceOf, unreachedSays } from './models'
import { COMPACTION, contextFor, sentWithEveryRequest, type McpServerAt } from './room'
import type { OpencodeStart } from './start'
import { opencodeName } from './tool-naming'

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
export function opencodeModel(model: string | undefined): string {
  if (!model?.trim()) throw new Error('Choose a model for this OpenCode connection.')
  return `${PROVIDER_ID}/${model}`
}

/** OpenCode's address of a model, as the endpoint's own id; null for another source's. */
export function endpointModelOf(value: string): string | null {
  return value.startsWith(`${PROVIDER_ID}/`) ? value.slice(PROVIDER_ID.length + 1) : null
}

/**
 * A local model can read for longer than OpenCode's five minutes before it says anything, and
 * OpenCode then sends the same request again. Some servers answer at once and are silent after.
 */
const LOCAL_SILENCE_MS = 3_600_000

function connectionProvider(start: OpencodeStart, models: readonly EndpointModel[]) {
  return {
    name: 'OpenCode',
    package: '@opencode/ai/providers/openai-compatible',
    settings: {
      baseURL: start.baseUrl,
      apiKey: start.apiKey ?? '',
      ...(start.apiKey === undefined && {
        headerTimeout: LOCAL_SILENCE_MS,
        chunkTimeout: LOCAL_SILENCE_MS,
      }),
    },
    models: Object.fromEntries(
      models.map((model) => [
        model.id,
        {
          name: model.id,
          capabilities: {
            tools: true,
            // OpenCode puts a line of text in place of a picture for a model without it.
            input: model.sees ? ['text', 'image'] : ['text'],
            output: ['text'],
            // Said for every model: OpenCode makes up levels for one it is told nothing about.
            reasoning: { supported: true, ...(model.efforts && { effort: model.efforts }) },
          },
          ...(model.context !== undefined && { limit: { context: model.context } }),
        },
      ]),
    ),
  }
}

/** BroCrew's own memory for an agent on OpenCode, which keeps none of its own. */
export const opencodeMemoryDir = (providerHome: string): string => join(providerHome, 'memory')

type Rule = { action: string; resource: '*'; effect: 'ask' | 'deny' }

const rules = (effect: Rule['effect'], actions: readonly string[]): Rule[] =>
  actions.map((action) => ({ action, resource: '*', effect }))

const toolsOf = (servers: readonly string[]): string[] =>
  servers.map((name) => `${opencodeName(name)}_*`)

/**
 * OpenCode allows everything unless told to ask. These are asked in both approval modes, so a
 * mode can change without a relaunch; the session answers what needs no card.
 */
const askRules = (mcpServers: readonly string[]): Rule[] =>
  rules('ask', ['edit', 'shell', 'webfetch', 'websearch', ...toolsOf(mcpServers)])

/**
 * The rules above come after each built-in agent's own, and the last match wins, so what the
 * read-only agents deny is said again for them.
 */
const stillDenied = (mcpServers: readonly string[]) => ({
  plan: { permissions: rules('deny', ['edit']) },
  explore: { permissions: rules('deny', ['edit', ...toolsOf(mcpServers)]) },
})

type OpencodeContext = ProviderRuntimeContext & { systemHint?: string }

export interface PreparedLaunch {
  readonly launch: Omit<OpencodeLaunch, 'program'>
  /** Every MCP server declared to the child, BroCrew's first when it has one. */
  readonly mcpServers: readonly string[]
  /** The profile's memory folder, as written and as the file system resolves it. */
  readonly memoryFolders: readonly string[]
  /** Whether Ollama's setting can give a model enough context; false where no Ollama runs it. */
  settingHelps(model?: string): boolean
  /** What a person is told when the model server is no longer there. */
  readonly ifUnreached: string
  /** The model server by the name a person knows. */
  readonly service: string
  /** Whether a model leaves a conversation enough room; true where that is not known. */
  fits(model: string, signal: AbortSignal): Promise<boolean>
  close(): Promise<void>
}

/** Make the private folders, serve BroCrew's tools, and write down what the child is told. */
export async function prepareLaunch(
  start: OpencodeStart,
  context: OpencodeContext,
  cwd: string,
  check: HostedToolCheck,
): Promise<PreparedLaunch> {
  const model = opencodeModel(context.model)
  const asked = context.model!
  const listed = await endpointModels(start, context.signal)
  // A named model the list leaves out, such as an alias, is still the one that was asked for. The
  // picker offers it every level the others have.
  const every = [...new Set(listed.flatMap((model) => model.efforts ?? []))]
  const models = listed.some((model) => model.id === asked)
    ? listed
    : [...listed, { id: asked, ...(every.length > 0 && { efforts: every }) }]
  const ids = models.map(({ id }) => id)
  const limits = await unusableModels(start, ids, context.signal)
  const unusable = limits.unusable.get(asked)
  if (unusable !== undefined)
    throw new StartRefused('opencode', 'the model', CANT_USE_TOOLS, {
      cause: unusable,
      isOurWords: true,
    })
  const contextsFor = async (model: string, ids: readonly string[], signal?: AbortSignal) =>
    limits.onOllama ? ollamaContexts(start, model, ids, signal) : new Map<string, ModelContext>()
  const contexts = new Map(await contextsFor(asked, ids, context.signal))
  const others: Record<string, McpServerAt> = {
    ...Object.fromEntries(
      (context.externalMcp?.servers ?? []).map(({ name, url }) => [name, { url }]),
    ),
    ...managedPluginHttpServers(context.managedPluginMcp),
  }
  /** What a conversation needs, asked for once; until then, what a person is told to raise it to. */
  let needed = 64_000
  let asking: Promise<number> | undefined
  const hasRoom = async (known?: ModelContext) => {
    if (!known?.isKept) return true
    asking ??= sentWithEveryRequest(context, Object.values(others), context.signal).then(contextFor)
    needed = await asking
    return known.tokens >= needed
  }
  const settingHelps = (model: string) => {
    const { atMost, tokens } = contexts.get(model) ?? { atMost: Infinity, tokens: 0 }
    return limits.onOllama && atMost >= needed && atMost > tokens
  }
  const known = contexts.get(asked)
  if (!(await hasRoom(known)))
    throw new StartRefused('opencode', 'the model', tooLittleContext(settingHelps(asked)), {
      cause: `${String(known?.tokens)} tokens, and ${String(needed)} are needed`,
      isOurWords: true,
    })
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
    await writeFile(instructions, context.systemHint)
  }

  const tools = context.agentTools
  const agentTools = tools && { name: tools.server, url: await routeAtHost(tools, check) }
  // Direct tools: in OpenCode's default "Code Mode" a model has to write code to reach them.
  const remote = (url: string, headers?: Record<string, string>) => ({
    type: 'remote',
    url,
    oauth: false,
    codemode: false,
    ...(headers && { headers }),
  })
  const servers = {
    ...(agentTools && { [agentTools.name]: remote(agentTools.url) }),
    ...Object.fromEntries(
      Object.entries(others).map(([name, { url, headers }]) => [name, remote(url, headers)]),
    ),
  }
  const skills = [context.sharedSkillsRoot, context.builtInSkills?.root].filter(
    (folder) => folder !== undefined,
  )

  const config = {
    model,
    update: 'disable',
    automations: false,
    compaction: COMPACTION,
    providers: {
      [PROVIDER_ID]: connectionProvider(
        start,
        models.map((model) => ({
          context: contexts.get(model.id)?.tokens,
          ...(limits.seeing.has(model.id) && { sees: true as const }),
          ...model,
        })),
      ),
    },
    policies: ONLY_THE_CONNECTION,
    permissions: askRules(Object.keys(servers)),
    agents: stillDenied(Object.keys(servers)),
    mcp: { servers },
    ...(instructions && { instructions: [instructions] }),
    ...(skills.length > 0 && { skills }),
  }

  return {
    launch: {
      cwd,
      env: buildChildEnv({
        ...agentGitHubEnv(home),
        ...folders,
        // OpenCode's own variables would otherwise point it past these folders, at the files and
        // saved accounts of the person's own OpenCode.
        OPENCODE_DB: 'opencode.db',
        OPENCODE_CONFIG_DIR: join(folders.XDG_CONFIG_HOME, 'opencode'),
        OPENCODE_CONFIG: '',
        OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
        // BroCrew composes the instructions; OpenCode would otherwise add CLAUDE.md files.
        OPENCODE_DISABLE_CLAUDE_CODE_PROMPT: '1',
      }),
    },
    mcpServers: Object.keys(servers),
    ifUnreached: unreachedSays(start),
    service: serviceOf(start),
    settingHelps: (model = asked) => settingHelps(model),
    async fits(model, signal) {
      const known = (await contextsFor(model, [model], signal)).get(model)
      if (known !== undefined) contexts.set(model, known)
      return hasRoom(known)
    },
    memoryFolders: [home, await realpath(home)].map(opencodeMemoryDir),
    async close() {
      if (instructions) await rm(instructions, { force: true })
    },
  }
}
