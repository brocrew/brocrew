import './helpers/runtimes-with-no-host'
/**
 * The OpenCode adapter against a scripted ACP child, with a stand-in endpoint for the model list.
 * The frames are shaped as OpenCode 2.4.5 writes them.
 */
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { StdioRequestRefused, type StdioIncoming } from '../src/internal/stdio-transport'
import { AsyncQueue } from '../src/internal/async-queue'
import { OpencodeRuntime, readEndpointModels } from '../src/opencode'
import type { OpencodeLaunch } from '../src/opencode/launch'
import { OpencodeSessionHandle } from '../src/opencode/session-handle'
import { ResumeError, type SessionHandle, type StartOptions } from '../src/runtime'
import type { AgentToolset, RuntimeEvent } from '../src/index'

type Frame = Record<string, unknown>

class ScriptedAcp {
  readonly requests: { method: string; params: Frame }[] = []
  readonly notified: { method: string; params: Frame }[] = []
  readonly responses: { id: string | number; result?: unknown; error?: unknown }[] = []
  readonly pid = 4242
  launch: OpencodeLaunch | undefined
  /** The answer owed for the prompt that is out. */
  prompt: { resolve(value: unknown): void; reject(error: unknown): void } | undefined
  resumeError: unknown
  /** A run with no prompt out, as the steering method finds it. */
  running = false
  private readonly queue = new AsyncQueue<StdioIncoming>()
  private readonly terminal = new AbortController()
  readonly closedSignal = this.terminal.signal
  /** The effort levels each model is offered with, by OpenCode's address of it. */
  levels: Record<string, string[]> = {}
  private readonly settings = new Map([
    ['model', 'brocrew/small-model'],
    ['mode', 'build'],
  ])

  private configOptions(): Frame {
    const values: Record<string, string[]> = {
      model: ['brocrew/small-model', 'brocrew/other-model'],
      mode: ['build', 'plan'],
    }
    const settings = new Map(this.settings)
    const levels = this.levels[settings.get('model')!]
    if (levels) {
      values['effort'] = [...levels, 'default']
      settings.set('effort', settings.get('effort') ?? 'default')
    } else settings.delete('effort')
    return {
      configOptions: [...settings].map(([id, currentValue]) => ({
        id,
        currentValue,
        options: values[id]!.map((value) => ({ value })),
      })),
    }
  }

  request(method: string, params: unknown): Promise<unknown> {
    const frame = params as Frame
    this.requests.push({ method, params: frame })
    switch (method) {
      case 'session/new':
        return Promise.resolve({ sessionId: 'ses_1', ...this.configOptions() })
      case 'session/resume':
        if (this.resumeError !== undefined) return Promise.reject(this.resumeError)
        return Promise.resolve(this.configOptions())
      case 'session/set_config_option':
        // A newly picked model starts at no level of its own.
        if (frame['configId'] === 'model') this.settings.delete('effort')
        this.settings.set(frame['configId'] as string, frame['value'] as string)
        return Promise.resolve(this.configOptions())
      case '_session/steering':
        return this.running
          ? Promise.reject(new StdioRequestRefused(method, { code: -32602, message: 'no data' }))
          : Promise.resolve({ outcome: 'promptRequired', reason: 'noRunningTurn' })
      case 'session/prompt':
        return new Promise((resolve, reject) => {
          this.prompt = { resolve, reject }
        })
      default:
        return Promise.resolve({})
    }
  }

  notify(method: string, params: unknown): void {
    this.notified.push({ method, params: params as Frame })
  }

  respond(id: string | number, result: unknown): void {
    this.responses.push({ id, result })
  }

  respondError(id: string | number, code: number, message: string): void {
    this.responses.push({ id, error: { code, message } })
  }

  incoming(): AsyncIterable<StdioIncoming> {
    return this.queue
  }

  update(update: Frame, sessionId = 'ses_1'): void {
    const params = { sessionId, update }
    this.queue.push({ kind: 'notification', method: 'session/update', params })
  }

  ask(id: number, method: string, params: Frame): void {
    this.queue.push({ kind: 'request', id, method, params: { sessionId: 'ses_1', ...params } })
  }

  die(): void {
    this.terminal.abort(new Error('opencode acp exited'))
    this.queue.close()
  }

  close(): Promise<void> {
    this.terminal.abort(new Error('closed'))
    this.queue.close()
    return Promise.resolve()
  }
}

const toolset: AgentToolset = {
  server: 'brobot',
  instructions: 'How to use these tools.',
  tools: [
    {
      name: 'list_tasks',
      description: 'List tasks.',
      input: { state: z.string().optional() },
      call: async () => ({ text: 'none' }),
    },
    {
      name: 'interrupt_agent',
      description: 'Stop another agent.',
      input: {},
      call: async () => ({ text: 'stopped' }),
    },
  ],
}

let home: string
/** The endpoint takes requests without a key, and what each one carried. */
let keyless = false
let sentKeys: (string | undefined)[] = []
/** What `/api/show` answers for a model; a model left out is one the server says nothing of. */
let shows: Record<string, unknown> = {}
/** The rows of the endpoint's model list. */
let rows: Frame[] = []
/** Set to have the endpoint answer something else. */
let answers: { status: number; body?: string } | undefined
let endpoint: Server
let baseUrl: string
const handles: SessionHandle[] = []

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'opencode-test-'))
  keyless = false
  sentKeys = []
  answers = undefined
  shows = {}
  rows = [{ id: 'small-model' }, { id: 'other-model' }]
  endpoint = createServer((request, response) => {
    if (request.url === '/api/show') {
      let body = ''
      request.on('data', (chunk) => (body += chunk))
      request.on('end', () => {
        const shown = shows[(JSON.parse(body) as { model: string }).model]
        response.writeHead(shown ? 200 : 404).end(JSON.stringify(shown ?? {}))
      })
      return
    }
    sentKeys.push(request.headers.authorization)
    if (answers) {
      response.writeHead(answers.status).end(answers.body)
      return
    }
    if (!keyless && request.headers.authorization !== 'Bearer own-key') {
      response.writeHead(401).end()
      return
    }
    response.end(JSON.stringify({ data: rows }))
  })
  await new Promise<void>((resolve) => endpoint.listen(0, '127.0.0.1', resolve))
  const address = endpoint.address() as { port: number }
  baseUrl = `http://127.0.0.1:${String(address.port)}/v1`
})

afterEach(async () => {
  for (const handle of handles.splice(0)) await handle.close()
  endpoint.close()
  await rm(home, { recursive: true, force: true })
})

function runtimeOver(acp: ScriptedAcp, apiKey = 'own-key'): OpencodeRuntime {
  return new OpencodeRuntime('/opt/opencode', { baseUrl, apiKey }, (launch) => {
    acp.launch = launch
    return acp
  })
}

const options = (more: Partial<StartOptions> = {}): StartOptions => ({
  providerHome: home,
  cwd: '/work',
  model: 'small-model',
  agentTools: toolset,
  ...more,
})

async function started(more: Partial<StartOptions> = {}, acp = new ScriptedAcp()) {
  const handle = await runtimeOver(acp).start(options(more))
  handles.push(handle)
  const events: RuntimeEvent[] = []
  void (async () => {
    for await (const event of handle.events()) events.push(event)
  })()
  const seen = <T extends RuntimeEvent['type']>(type: T) =>
    events.filter((event): event is Extract<RuntimeEvent, { type: T }> => event.type === type)
  const arrived = async <T extends RuntimeEvent['type']>(type: T) => {
    await vi.waitFor(() => expect(seen(type).length).toBeGreaterThan(0))
    return seen(type).at(-1)!
  }
  return { acp, handle, events, seen, arrived }
}

const configOf = (acp: ScriptedAcp) =>
  JSON.parse(acp.launch!.env['OPENCODE_CONFIG_CONTENT']!) as {
    model: string
    providers: Record<string, { settings: unknown; models: Record<string, unknown> }>
    mcp: { servers: Record<string, unknown> }
    permissions: { action: string }[]
    agents: Record<string, { permissions: { action: string; effect: string }[] }>
    policies: { resource: string; effect: string }[]
    instructions: string[]
  }

describe('an OpenCode launch', () => {
  it('declares the connection as the only source, and BroCrew tools as direct ones', async () => {
    const { acp, handle } = await started({ systemHint: 'Be brief.' })

    const config = configOf(acp)
    expect(config).toMatchObject({ automations: false })
    expect(Object.keys(config['providers'])).toEqual(['brocrew'])
    expect(config['policies'].at(0)).toMatchObject({ resource: '*', effect: 'deny' })
    expect(config['policies'].at(-1)).toMatchObject({ resource: 'brocrew', effect: 'allow' })
    expect(config['providers']['brocrew']!.settings).toEqual({
      baseURL: baseUrl,
      apiKey: 'own-key',
    })
    expect(Object.keys(config['providers']['brocrew']!.models)).toEqual([
      'small-model',
      'other-model',
    ])
    expect(config['model']).toBe('brocrew/small-model')
    expect(config['mcp'].servers['brobot']).toMatchObject({ type: 'remote', codemode: false })
    const asks = config['permissions'].map((rule) => rule.action)
    expect(asks).toEqual(['edit', 'shell', 'webfetch', 'brobot_*'])
    expect(await readFile(config['instructions'][0]!, 'utf8')).toBe('Be brief.')
    expect(acp.launch!.env['XDG_DATA_HOME']).toBe(join(home, 'data'))
    expect(acp.launch!.cwd).toBe('/work')
    expect(handle.ref).toMatchObject({ provider: 'opencode', sessionId: 'ses_1', cwd: '/work' })

    await handle.close()
    expect(await readdir(join(home, 'instructions'))).toEqual([])
  })

  it('declares granted and plugin MCP servers as direct tools that are asked about', async () => {
    const { acp } = await started({
      externalMcp: { servers: [{ name: 'docs', url: 'http://127.0.0.1:1/mcp' }] },
      managedPluginMcp: [
        { name: 'plugin-notes', url: 'http://127.0.0.1:2/mcp', capability: 'a'.repeat(64) },
      ],
    })
    const config = configOf(acp)
    expect(config.mcp.servers['docs']).toMatchObject({ codemode: false })
    expect(config.mcp.servers['plugin-notes']).toMatchObject({
      codemode: false,
      headers: { Authorization: `Bearer ${'a'.repeat(64)}` },
    })
    expect(config.permissions.map((rule) => rule.action)).toEqual(
      expect.arrayContaining(['docs_*', 'plugin-notes_*']),
    )
  })

  it('writes a server’s name as OpenCode does, in the rules and back on the card', async () => {
    const { acp, handle, arrived } = await started({
      externalMcp: { servers: [{ name: 'linear.app', url: 'http://127.0.0.1:1/mcp' }] },
    })
    const config = configOf(acp)
    expect(config.permissions.map((rule) => rule.action)).toContain('linear_app_*')
    const denied = (agent: string) => config.agents[agent]!.permissions.map((rule) => rule.action)
    expect(denied('plan')).toEqual(['edit'])
    expect(denied('explore')).toEqual(['edit', 'brobot_*', 'linear_app_*'])
    await handle.send('go')
    acp.ask(1, 'session/request_permission', permission('linear_app_search'))
    expect(await arrived('permission_request')).toMatchObject({
      action: 'mcp__linear.app__search',
      mcpToolCall: { server: 'linear.app', tool: 'search' },
    })
  })

  it('asks a keyless endpoint without a key, and keeps its model ids as they are', async () => {
    keyless = true
    process.env['OPENAI_API_KEY'] = 'decoy-from-the-shell'
    try {
      const acp = new ScriptedAcp()
      const runtime = new OpencodeRuntime('/opt/opencode', { baseUrl }, (launch) => {
        acp.launch = launch
        return acp
      })
      handles.push(await runtime.start(options({ model: 'vendor/model:7b' })))
      expect(sentKeys).toEqual([undefined])
      const config = configOf(acp)
      expect(config.providers['brocrew']!.settings).toEqual({ baseURL: baseUrl, apiKey: '' })
      expect(config.model).toBe('brocrew/vendor/model:7b')
      expect(Object.keys(config.providers['brocrew']!.models)).toContain('vendor/model:7b')
      expect(acp.requests.map((request) => request.method)).toContain('session/new')
    } finally {
      delete process.env['OPENAI_API_KEY']
    }
  })

  it('keeps OpenCode’s own variables from pointing it at the person’s files', async () => {
    vi.stubEnv('OPENCODE_DB', '/theirs/opencode.db')
    vi.stubEnv('OPENCODE_CONFIG_DIR', '/theirs')
    vi.stubEnv('OPENCODE_CONFIG', '/theirs/opencode.json')
    try {
      const { acp } = await started()
      expect(acp.launch!.env).toMatchObject({
        OPENCODE_DB: 'opencode.db',
        OPENCODE_CONFIG_DIR: join(home, 'config', 'opencode'),
        OPENCODE_CONFIG: '',
      })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('refuses a key the endpoint refuses, before any program starts', async () => {
    const acp = new ScriptedAcp()
    await expect(runtimeOver(acp, 'wrong').start(options())).rejects.toThrow(
      'did not accept this key.',
    )
    expect(acp.launch).toBeUndefined()
  })

  it('says why a model list cannot be used, the same to a check and a start', async () => {
    const read = (apiKey?: string) => readEndpointModels({ baseUrl, ...(apiKey && { apiKey }) })
    const host = new URL(baseUrl).host
    const refusal = (reason: string, more = {}) => ({
      refused: { ok: false, reason, ...more },
      answered: true,
    })
    expect(await read('wrong')).toEqual(
      refusal(`${host} did not accept this key.`, { rejected: true }),
    )
    expect(await read()).toEqual(refusal('This endpoint requires a key.'))
    answers = { status: 403 }
    expect(await read('own-key')).toEqual(
      refusal(`${host} refused this key. Check its permissions.`),
    )
    answers = { status: 200, body: '{"data":[]}' }
    expect(await read('own-key')).toEqual(refusal(`${host} lists no models.`))
    await expect(runtimeOver(new ScriptedAcp()).start(options())).rejects.toThrow(
      'lists no models.',
    )
    answers = { status: 200, body: '<html>' }
    expect(await read('own-key')).toMatchObject({
      refused: { ok: false, reason: 'Check the model URL.' },
      answered: false,
    })
  })

  it('lists the endpoint models, the first as the default', async () => {
    const models = await runtimeOver(new ScriptedAcp()).listModels({ providerHome: home })
    expect(models).toEqual([
      { id: 'small-model', label: 'small-model', isDefault: true },
      { id: 'other-model', label: 'other-model' },
    ])
  })
})

describe('the effort levels an endpoint reports', () => {
  const effort = { supported_levels: ['low', 'high', 'max'], default_level: 'high' }
  const declared = (acp: ScriptedAcp) =>
    Object.fromEntries(
      Object.entries(configOf(acp).providers['brocrew']!.models).map(([id, model]) => [
        id,
        (model as { capabilities: { reasoning: unknown } }).capabilities.reasoning,
      ]),
    )
  const efforts = (acp: ScriptedAcp) =>
    acp.requests
      .filter((request) => request.params['configId'] === 'effort')
      .map((request) => request.params['value'])

  beforeEach(() => {
    rows = [{ id: 'small-model', effort }, { id: 'other-model' }]
  })

  it('are listed with their default, and a model with none reported says nothing', async () => {
    const [small, other] = await runtimeOver(new ScriptedAcp()).listModels({ providerHome: home })
    expect(small?.efforts?.map((level) => level.id)).toEqual(['low', 'high', 'max'])
    expect(small?.defaultEffort).toBe('high')
    expect(other).toEqual({ id: 'other-model', label: 'other-model' })
  })

  it.each([
    ['no list', { default_level: 'high' }],
    ['an empty list', { supported_levels: [] }],
    ['a list of anything but names', { supported_levels: [3, null] }],
    ['text', 'high'],
  ])('are left out when the endpoint sends %s', async (_, sent) => {
    rows = [{ id: 'small-model', effort: sent }]
    const listed = await runtimeOver(new ScriptedAcp()).listModels({ providerHome: home })
    expect(listed).toEqual([{ id: 'small-model', label: 'small-model', isDefault: true }])
  })

  it('leave out a default that is not one of them', async () => {
    rows = [{ id: 'small-model', effort: { ...effort, default_level: 'extreme' } }]
    const [small] = await runtimeOver(new ScriptedAcp()).listModels({ providerHome: home })
    expect(small?.efforts).toHaveLength(3)
    expect(small).not.toHaveProperty('defaultEffort')
  })

  it('are declared to OpenCode, which is told not to make up any for the others', async () => {
    const { acp } = await started()
    expect(declared(acp)).toEqual({
      'small-model': { supported: true, effort: ['low', 'high', 'max'] },
      'other-model': { supported: true },
    })
  })

  it('are all declared for a model the list leaves out, as the picker offers them', async () => {
    const { acp } = await started({ model: 'added-model' })
    expect(declared(acp)['added-model']).toEqual({
      supported: true,
      effort: ['low', 'high', 'max'],
    })
  })

  it('are set before the first prompt, and again after a change of effort or model', async () => {
    const acp = new ScriptedAcp()
    acp.levels = { 'brocrew/small-model': ['low', 'high', 'max'] }
    const { handle } = await started({ reasoningEffort: 'low' }, acp)
    expect(efforts(acp)).toEqual(['low'])
    expect(handle.agentInfo).toMatchObject({
      reasoningEffort: 'low',
      reasoningEffortReported: true,
    })
    const turn = async () => {
      await handle.send('go')
      acp.prompt!.resolve({ stopReason: 'end_turn' })
      await vi.waitFor(() => expect(handle.status()).toBe('idle'))
    }
    await handle.setReasoningEffort('max')
    await turn()
    expect(efforts(acp)).toEqual(['low', 'max'])

    await handle.setModel('other-model')
    await handle.setReasoningEffort(undefined)
    await turn()
    expect(efforts(acp)).toEqual(['low', 'max'])
    expect(handle.agentInfo).not.toHaveProperty('reasoningEffort')

    await handle.setModel('small-model')
    await handle.setReasoningEffort('high')
    await turn()
    expect(efforts(acp)).toEqual(['low', 'max', 'high'])
  })
})

describe('a model the server says cannot use tools', () => {
  const onAServer = (acp: ScriptedAcp) =>
    new OpencodeRuntime('/opt/opencode', { baseUrl }, () => acp)

  beforeEach(() => {
    keyless = true
    shows = { 'small-model': { capabilities: ['completion'] } }
  })

  it('is listed with why, and another is the default', async () => {
    const listed = await onAServer(new ScriptedAcp()).listModels({ providerHome: home })
    expect(listed).toEqual([
      { id: 'small-model', label: 'small-model', unusable: 'No tool support' },
      { id: 'other-model', label: 'other-model', isDefault: true },
    ])
  })

  it('is refused at a start before any program starts', async () => {
    const acp = new ScriptedAcp()
    await expect(onAServer(acp).start(options())).rejects.toThrow('can’t use tools')
    expect(acp.requests).toEqual([])
  })

  it.each([
    ['says nothing', {}],
    ['lists no names', { capabilities: [null] }],
    ['lists numbers', { capabilities: [42] }],
  ])('leaves a model selectable when the server %s', async (_, shown) => {
    shows = { 'small-model': shown }
    const listed = await onAServer(new ScriptedAcp()).listModels({ providerHome: home })
    expect(listed.map((model) => model.unusable)).toEqual([undefined, undefined])
  })
})

describe('an OpenCode turn a model cannot run', () => {
  const TOO_LITTLE =
    'Too little context for BroCrew. Raise Ollama’s context to 64,000+ or choose another model.'

  beforeEach(() => {
    keyless = true
    shows = { 'small-model': { capabilities: ['completion', 'tools'] } }
  })

  async function onOllama() {
    const acp = new ScriptedAcp()
    const handle = await new OpencodeRuntime('/opt/opencode', { baseUrl }, () => acp).start(
      options(),
    )
    handles.push(handle)
    const events: RuntimeEvent[] = []
    void (async () => {
      for await (const event of handle.events()) events.push(event)
    })()
    const seen = (type: RuntimeEvent['type']) => events.filter((event) => event.type === type)
    return { acp, handle, seen }
  }

  it.each([
    [
      'Internal error: registry/library/no-tools-model does not support tools',
      'This model can’t use tools. Pick another model.',
    ],
    ['Internal error: request (100 tokens) exceeds the available context size (50)', TOO_LITTLE],
    [
      'Internal error: the prompt is longer than the context length currently available to the model',
      TOO_LITTLE,
    ],
  ])('says %s in one plain line, and runs on the next model', async (raw, line) => {
    const { acp, handle, seen } = await onOllama()
    await handle.send('go')
    acp.prompt!.reject(new StdioRequestRefused('session/prompt', { code: -32603, message: raw }))
    await vi.waitFor(() => expect(seen('turn').at(-1)).toMatchObject({ state: 'failed' }))
    expect(seen('error')).toEqual([
      expect.objectContaining({
        message: raw,
        presentation: expect.objectContaining({ message: line }),
      }),
    ])
    await handle.setModel('other-model')
    await handle.send('again')
    await vi.waitFor(() =>
      expect(acp.requests.filter((one) => one.method === 'session/prompt')).toHaveLength(2),
    )
    expect(acp.requests).toContainEqual({
      method: 'session/set_config_option',
      params: { sessionId: 'ses_1', configId: 'model', value: 'brocrew/other-model' },
    })
    acp.prompt!.resolve({ stopReason: 'end_turn' })
    await vi.waitFor(() => expect(seen('turn').at(-1)).toMatchObject({ state: 'completed' }))
  })

  it.each(['refused', 'completed'])(
    'says one plain line when compaction fails and the prompt is then %s',
    async (ending) => {
      const { acp, handle, seen } = await onOllama()
      await handle.send('go')
      acp.update({
        sessionUpdate: 'compaction_update',
        status: 'failed',
        error: 'The compaction request cannot be reduced further',
      })
      if (ending === 'refused') {
        const message = 'Internal error: request (100 tokens) exceeds the available context size'
        acp.prompt!.reject(new StdioRequestRefused('session/prompt', { code: -32603, message }))
      } else acp.prompt!.resolve({ stopReason: 'end_turn' })
      await vi.waitFor(() => expect(seen('turn')).toHaveLength(1))
      // Every raw diagnostic stays; the transcript shows one line however many say the same.
      const errors = seen('error') as Extract<RuntimeEvent, { type: 'error' }>[]
      expect(errors).toHaveLength(ending === 'refused' ? 2 : 1)
      for (const error of errors) {
        expect(error.presentation).toEqual({
          message: TOO_LITTLE,
          level: 'error',
          repeat: 'same-message-once',
        })
      }
    },
  )

  it('does not tell a keyed endpoint’s user to set Ollama', async () => {
    const { acp, handle, arrived } = await started()
    await handle.send('go')
    acp.prompt!.reject(
      new StdioRequestRefused('session/prompt', {
        code: -32603,
        message: 'Internal error: context_length_exceeded',
      }),
    )
    expect(await arrived('error')).toMatchObject({
      presentation: { message: 'Too little context for BroCrew. Choose another model.' },
    })
  })
})

describe('an OpenCode turn', () => {
  it('streams text, tools and file changes, and ends on the program’s word', async () => {
    const { acp, handle, seen, arrived } = await started()
    const accepted = vi.fn()
    await handle.send('go', undefined, accepted)
    expect(handle.status()).toBe('working')

    acp.update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Hm.' } })
    acp.update({
      sessionUpdate: 'agent_message_chunk',
      messageId: 'm1',
      content: { type: 'text', text: 'Looking' },
    })
    acp.update({
      sessionUpdate: 'tool_call',
      toolCallId: 't1',
      name: 'brobot_list_tasks',
      status: 'pending',
      rawInput: {},
    })
    acp.update({
      sessionUpdate: 'tool_call_update',
      toolCallId: 't1',
      status: 'in_progress',
      rawInput: { state: 'open' },
    })
    acp.update({
      sessionUpdate: 'tool_call_update',
      toolCallId: 't1',
      status: 'completed',
      content: [{ type: 'content', content: { type: 'text', text: 'none' } }],
    })
    acp.update({
      sessionUpdate: 'tool_call',
      toolCallId: 't2',
      name: 'edit',
      status: 'pending',
      rawInput: {},
    })
    acp.update({
      sessionUpdate: 'tool_call_update',
      toolCallId: 't2',
      status: 'completed',
      content: [{ type: 'diff', path: '/work/a.txt', oldText: 'a', newText: 'b' }],
    })
    acp.update({ sessionUpdate: 'usage_update', used: 100, size: 1000 })
    acp.update({ sessionUpdate: 'something_new' })
    acp.update(
      { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'x' } },
      'ses_other',
    )
    acp.prompt!.resolve({ stopReason: 'end_turn' })

    expect(await arrived('turn')).toMatchObject({ state: 'completed' })
    expect(accepted).toHaveBeenCalledOnce()
    expect(seen('assistant_message').map((event) => event.text)).toEqual(['Looking'])
    expect(seen('thinking').map((event) => event.phase)).toEqual(['delta', 'complete'])
    expect(seen('tool_call').map((event) => [event.name, event.summary])).toEqual([
      ['mcp__brobot__list_tasks', '{"state":"open"}'],
      ['edit', 'edit'],
    ])
    expect(seen('tool_result').map((event) => [event.id, event.ok])).toEqual([
      ['t1', true],
      ['t2', true],
    ])
    expect(seen('file_change')[0]!.changes).toEqual([{ path: '/work/a.txt', status: 'modified' }])
    expect(seen('context_reading')[0]!.reading).toMatchObject({ used: 100, window: 1000 })
    expect(seen('unknown')).toHaveLength(1)
    expect(await handle.toolAnswer!('t1')).toMatchObject({ parts: [{ text: 'none' }] })
    expect(handle.status()).toBe('idle')
  })

  it('gives each send its own receipt, whatever order the results come in', async () => {
    const act = (digit: string) => `message_act_${digit.repeat(8)}-0000-4000-8000-000000000000`
    const send: AgentToolset['tools'][number] = {
      name: 'message_agent',
      description: 'Send a message.',
      input: { agent: z.string(), text: z.string() },
      call: async ({ agent }) =>
        agent === 'nobody'
          ? { text: 'Not sent.' }
          : {
              text: `Sent to ${String(agent)}.`,
              structured: {
                outcome: 'ok',
                delivery: 'sent',
                kind: 'note',
                agent,
                messageAct: act(agent === 'first' ? '1' : '2'),
              },
            },
    }
    const { acp, handle, seen, arrived } = await started({
      agentTools: { ...toolset, tools: [send] },
    })
    await handle.send('go')
    const client = new Client({ name: 'opencode', version: '1' })
    const { url } = configOf(acp).mcp.servers['brobot'] as { url: string }
    await client.connect(new StreamableHTTPClientTransport(new URL(url)))
    const sends = ['first', 'second', 'nobody'].map((agent) => ({ agent, text: 'hello' }))
    for (const args of sends) await client.callTool({ name: 'message_agent', arguments: args })
    await client.close()
    for (const { agent, text } of [...sends].reverse()) {
      const call = { toolCallId: agent, rawInput: { agent, text } }
      acp.update({ sessionUpdate: 'tool_call', name: 'brobot_message_agent', ...call })
      acp.update({
        sessionUpdate: 'tool_call_update',
        toolCallId: agent,
        status: 'completed',
        content: [
          {
            type: 'content',
            content: { type: 'text', text: agent === 'nobody' ? 'Not sent.' : `Sent to ${agent}.` },
          },
        ],
      })
    }
    acp.prompt!.resolve({ stopReason: 'end_turn' })
    await arrived('turn')
    expect(seen('tool_result').map((event) => [event.id, event.messageAct])).toEqual([
      ['nobody', undefined],
      ['second', act('2')],
      ['first', act('1')],
    ])
  })

  it('ends a turn stopped while its settings were being applied, and sends nothing', async () => {
    const { acp, handle, arrived } = await started()
    await handle.setPlanMode(true)
    const sending = handle.send('go')
    await handle.interrupt()
    await sending
    expect(await arrived('turn')).toMatchObject({ state: 'interrupted' })
    expect(acp.requests.map((request) => request.method)).not.toContain('session/prompt')
  })

  it('offers compact and skills, and says a command cannot run', async () => {
    const { acp, handle, arrived } = await started()
    acp.update({
      sessionUpdate: 'available_commands_update',
      availableCommands: [{ name: 'init' }, { name: 'compact' }, { name: 'a-skill' }],
    })
    await vi.waitFor(async () =>
      expect((await handle.providerCommands!()).commands.map((command) => command.name)).toEqual([
        'compact',
        'a-skill',
      ]),
    )
    await handle.send('/init now')
    expect(await arrived('turn')).toMatchObject({ state: 'failed' })
    expect(await arrived('error')).toMatchObject({
      message: 'OpenCode’s /init can’t run here yet.',
    })
    expect(acp.requests.map((request) => request.method)).not.toContain('session/prompt')
  })

  it('does not give a cancelled send’s receipt to a later one', async () => {
    const { acp, handle, seen } = await started()
    const noted = handle as OpencodeSessionHandle
    const args = { agent: 'W1', text: 'hello' }
    const turns = () => seen('turn').length
    await handle.send('go')
    noted.noteReceipt({ args, answer: 'Sent.', messageAct: 'message_act_stale' })
    acp.prompt!.resolve({ stopReason: 'cancelled' })
    await vi.waitFor(() => expect(turns()).toBe(1))
    await handle.send('again')
    const call = { toolCallId: 't1', rawInput: args }
    acp.update({ sessionUpdate: 'tool_call', name: 'brobot_message_agent', ...call })
    acp.update({
      sessionUpdate: 'tool_call_update',
      toolCallId: 't1',
      status: 'completed',
      content: [{ type: 'content', content: { type: 'text', text: 'Sent.' } }],
    })
    acp.prompt!.resolve({ stopReason: 'end_turn' })
    await vi.waitFor(() => expect(turns()).toBe(2))
    expect(seen('tool_result')[0]!.messageAct).toBeUndefined()
  })

  it('cancels with session/cancel and records the interrupted ending', async () => {
    const { acp, handle, arrived } = await started()
    await handle.send('go')
    await handle.interrupt()
    expect(acp.notified).toEqual([{ method: 'session/cancel', params: { sessionId: 'ses_1' } }])
    acp.prompt!.resolve({ stopReason: 'cancelled' })
    expect(await arrived('turn')).toMatchObject({ state: 'interrupted' })
  })

  it('fails the turn in the program’s words, marking a refused key', async () => {
    const { acp, handle, arrived } = await started()
    await handle.send('go')
    acp.prompt!.reject(
      new StdioRequestRefused('session/prompt', {
        code: -32000,
        message: 'Authentication required',
      }),
    )
    expect(await arrived('turn')).toMatchObject({
      state: 'failed',
      loginRefused: true,
      onAKey: true,
    })
    expect(await arrived('error')).toMatchObject({ message: 'Authentication required' })
  })

  it('ends the session when the program dies', async () => {
    const { acp, handle, arrived } = await started()
    await handle.send('go')
    acp.die()
    expect(await arrived('error')).toMatchObject({ fatal: true, message: 'opencode acp exited' })
    await vi.waitFor(() => expect(handle.status()).toBe('errored'))
  })

  it('applies a new model and plan mode before the next prompt', async () => {
    const { acp, handle } = await started()
    await handle.setModel('other-model')
    await handle.setPlanMode(true)
    await handle.send('go')
    expect(
      acp.requests
        .filter((request) => request.method === 'session/set_config_option')
        .map((request) => [request.params['configId'], request.params['value']]),
    ).toEqual([
      ['model', 'brocrew/other-model'],
      ['mode', 'plan'],
    ])
    expect(handle.agentInfo?.model).toBe('other-model')
    expect(handle.planNeedsGoAhead).toBe(true)
    acp.prompt!.resolve({ stopReason: 'end_turn' })
  })

  it('compacts as a turn and says that instructions are not read', async () => {
    const { acp, handle } = await started()
    expect(await handle.compact('keep the numbers')).toEqual({
      compacted: true,
      note: 'OpenCode compacts without instructions.',
    })
    expect(acp.requests.at(-1)!.params['prompt']).toEqual([{ type: 'text', text: '/compact' }])
    acp.prompt!.resolve({ stopReason: 'end_turn' })
  })
})

describe('a run OpenCode starts by itself', () => {
  async function woken() {
    const session = await started()
    const { acp, handle, seen } = session
    await handle.send('go')
    acp.prompt!.resolve({ stopReason: 'end_turn' })
    await vi.waitFor(() => expect(seen('turn')).toHaveLength(1))
    acp.running = true
    acp.update({
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'The build finished.' },
    })
    await vi.waitFor(() => expect(handle.status()).toBe('working'))
    return session
  }

  it('is ended once OpenCode has no run going, and not before', async () => {
    const { acp, handle, seen } = await woken()
    const asked = () => acp.requests.filter((one) => one.method === '_session/steering').length
    await vi.waitFor(() => expect(asked()).toBeGreaterThan(0), { timeout: 3000 })
    expect(handle.status()).toBe('working')
    acp.running = false
    await vi.waitFor(() => expect(handle.status()).toBe('idle'), { timeout: 3000 })
    expect(seen('turn').at(-1)).toMatchObject({ state: 'completed' })
    expect(seen('assistant_message').at(-1)!.text).toBe('The build finished.')
  })

  it('does not swallow the answer to a prompt sent while it is going', async () => {
    const { acp, handle, seen } = await woken()
    // The run's last output is a finished tool, so nothing is left streaming to be closed.
    const call = { toolCallId: 't9', name: 'shell', rawInput: {} }
    acp.update({ sessionUpdate: 'tool_call', status: 'completed', ...call })
    await vi.waitFor(() => expect(seen('tool_result')).toHaveLength(1))
    await handle.send('and this')
    acp.running = false
    // The answer can arrive with nothing streamed before it, as a refusal does.
    acp.prompt!.resolve({ stopReason: 'end_turn' })
    await vi.waitFor(() => expect(handle.status()).toBe('idle'))
    expect(seen('turn').at(-1)).toMatchObject({ state: 'completed' })
  })

  it('is stopped by closing and resuming its session, and takes the next prompt', async () => {
    const { acp, handle, seen } = await woken()
    await handle.interrupt()
    expect(handle.status()).toBe('idle')
    expect(seen('turn').at(-1)).toMatchObject({ state: 'interrupted' })
    expect(acp.requests.slice(-2).map((one) => one.method)).toEqual([
      'session/close',
      'session/resume',
    ])
    await handle.send('next')
    acp.prompt!.resolve({ stopReason: 'end_turn' })
    await vi.waitFor(() => expect(seen('turn')).toHaveLength(3))
    expect(seen('turn').at(-1)).toMatchObject({ state: 'completed' })
  })
})

const permission = (name: string, more: Frame = {}) => ({
  toolCall: { toolCallId: 't1', name, kind: 'other', rawInput: more },
  options: [{ optionId: 'once' }, { optionId: 'always' }, { optionId: 'reject' }],
})

describe('an OpenCode permission request', () => {
  it('is a card in ask mode, and the answer selects OpenCode’s option', async () => {
    const { acp, handle, arrived } = await started()
    await handle.send('go')
    acp.ask(7, 'session/request_permission', permission('shell', { command: 'rm -rf build' }))
    const card = await arrived('permission_request')
    expect(card).toMatchObject({ action: 'shell', detail: 'rm -rf build', kind: 'command' })
    expect(handle.status()).toBe('waiting_permission')
    await expect(handle.respondPermission(card.id, { outcome: 'allow_always' })).rejects.toThrow(
      'did not offer',
    )
    await handle.respondPermission(card.id, { outcome: 'allow' })
    await vi.waitFor(() =>
      expect(acp.responses).toEqual([
        { id: 7, result: { outcome: { outcome: 'selected', optionId: 'once' } } },
      ]),
    )
    expect(handle.status()).toBe('working')
    await expect(handle.respondPermission(card.id, { outcome: 'allow' })).rejects.toThrow()
  })

  it('leaves registered BroCrew tools to their rails and cards an unknown tool', async () => {
    const { acp, handle, arrived, seen } = await started()
    await handle.send('go')
    acp.ask(1, 'session/request_permission', permission('brobot_list_tasks'))
    await vi.waitFor(() => expect(acp.responses).toHaveLength(1))
    expect(seen('permission_request')).toHaveLength(0)
    acp.ask(2, 'session/request_permission', permission('brobot_interrupt_agent'))
    await vi.waitFor(() => expect(acp.responses).toHaveLength(2))
    expect(seen('permission_request')).toHaveLength(0)
    acp.ask(3, 'session/request_permission', permission('brobot_unknown_tool'))
    expect(await arrived('permission_request')).toMatchObject({
      action: 'mcp__brobot__unknown_tool',
      mcpToolCall: { server: 'brobot', tool: 'unknown_tool' },
    })
  })

  it('lets the agent edit its own memory without a card, and nothing beside it', async () => {
    const { acp, handle, arrived, seen } = await started()
    await handle.send('go')
    const edit = (path: string) => ({
      toolCall: { toolCallId: 't1', name: 'write', kind: 'edit', locations: [{ path }] },
      options: [],
    })
    acp.ask(1, 'session/request_permission', edit(join(home, 'memory', 'MEMORY.md')))
    await vi.waitFor(() => expect(acp.responses).toHaveLength(1))
    expect(seen('permission_request')).toHaveLength(0)
    acp.ask(2, 'session/request_permission', edit(join(home, 'memory', '..', 'config', 'a')))
    expect(await arrived('permission_request')).toMatchObject({ kind: 'file', action: 'write' })
  })

  it('is answered once without a card in auto mode', async () => {
    const { acp, handle, seen } = await started({ approvalMode: 'auto' })
    await handle.send('go')
    acp.ask(3, 'session/request_permission', permission('shell', { command: 'ls' }))
    await vi.waitFor(() =>
      expect(acp.responses).toEqual([
        { id: 3, result: { outcome: { outcome: 'selected', optionId: 'once' } } },
      ]),
    )
    expect(seen('permission_request')).toHaveLength(0)
  })
})

describe('an open OpenCode card', () => {
  it('is cancelled once by a stop, and by the person’s own cancel', async () => {
    const { acp, handle, arrived } = await started()
    await handle.send('go')
    acp.ask(4, 'session/request_permission', permission('shell', { command: 'sleep 9' }))
    await arrived('permission_request')
    await handle.interrupt()
    await vi.waitFor(() =>
      expect(acp.responses).toEqual([{ id: 4, result: { outcome: { outcome: 'cancelled' } } }]),
    )
    expect(acp.notified).toHaveLength(1)
    acp.prompt!.resolve({ stopReason: 'cancelled' })
    expect(await arrived('turn')).toMatchObject({ state: 'interrupted' })

    await handle.send('again')
    acp.ask(5, 'session/request_permission', permission('shell', { command: 'sleep 9' }))
    await vi.waitFor(async () => {
      await handle.respondPermission('permission-2', { outcome: 'cancel' })
    })
    await vi.waitFor(() => expect(acp.notified).toHaveLength(2))
  })

  it('closes without writing to the program it has stopped', async () => {
    const { acp, handle, arrived } = await started()
    await handle.send('go')
    acp.ask(6, 'session/request_permission', permission('shell', { command: 'sleep 9' }))
    await arrived('permission_request')
    await handle.close()
    expect(handle.status()).toBe('ended')
    expect(acp.notified).toEqual([])
  })
})

describe('an OpenCode question', () => {
  it('asks the person and sends the choice back as form content', async () => {
    const { acp, handle, arrived } = await started()
    await handle.send('go')
    acp.ask(9, 'elicitation/create', {
      mode: 'form',
      message: 'Questions',
      requestedSchema: {
        type: 'object',
        properties: {
          q0: {
            type: 'string',
            title: 'Day',
            description: 'Which day?',
            oneOf: [{ const: 'Friday' }],
          },
          q0_custom: { type: 'string', title: 'Day (other)' },
        },
      },
    })
    const card = await arrived('user_input_request')
    expect(card.questions).toEqual([
      {
        id: 'q0',
        prompt: 'Which day?',
        header: 'Day',
        options: [{ label: 'Friday' }],
        allowOther: true,
      },
    ])
    await handle.respondUserInput(card.id, { kind: 'answer', answers: { q0: 'Monday' } })
    await vi.waitFor(() =>
      expect(acp.responses).toEqual([
        { id: 9, result: { action: 'accept', content: { q0_custom: 'Monday' } } },
      ]),
    )
  })
})

describe('an OpenCode resume', () => {
  it('reopens the named session in its folder', async () => {
    const acp = new ScriptedAcp()
    const ref = { provider: 'opencode' as const, sessionId: 'ses_9', cwd: '/work', rotation: 2 }
    const handle = await runtimeOver(acp).resume(ref, { providerHome: home, model: 'small-model' })
    handles.push(handle)
    expect(
      acp.requests.find((request) => request.method === 'session/resume')?.params,
    ).toMatchObject({
      sessionId: 'ses_9',
      cwd: '/work',
    })
    expect(handle.ref).toEqual(ref)
    expect(handle).toBeInstanceOf(OpencodeSessionHandle)
  })

  it('says the session is gone only when OpenCode does', async () => {
    const ref = { provider: 'opencode' as const, sessionId: 'ses_9', cwd: '/work', rotation: 0 }
    const resumed = (error: unknown) => {
      const acp = new ScriptedAcp()
      acp.resumeError = new StdioRequestRefused('session/resume', error)
      return runtimeOver(acp)
        .resume(ref, { providerHome: home, model: 'small-model' })
        .catch((caught: unknown) => caught)
    }
    const gone = await resumed({
      code: -32602,
      message: 'session not found',
      data: { sessionId: 'ses_9' },
    })
    expect(gone).toBeInstanceOf(ResumeError)
    expect((gone as ResumeError).noSuchSession).toBe(true)
    const other = await resumed({ code: -32603, message: 'database is locked' })
    expect((other as ResumeError).noSuchSession).toBe(false)
  })
})
