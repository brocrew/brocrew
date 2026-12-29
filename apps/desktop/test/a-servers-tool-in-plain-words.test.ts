import { expect, it } from 'vitest'
import type { RuntimeEvent } from '@brobot2/runtime'
import { providerRecord } from '@brobot2/shared'
import type { KeptRules } from '../src/shared/runtime-ipc'
import type { PluginInstructionSource } from '../src/main/plugins/instructions'
import { BeingDoneTracker } from '../src/main/runtime/being-done'
import { eventInWords, keptInWords } from '../src/main/runtime/server-tool-words'

/**
 * A server's tool goes by the same plain words in its call, a question and the list of kept rules.
 * The rule itself, which a provider matches and keeps, is never touched.
 */

type Asked = Extract<RuntimeEvent, { type: 'permission_request' }>
type Rule = NonNullable<NonNullable<Asked['scope']['grants']>['allow_always']>[number]
const plugins = {
  instructionCatalogue: () => [
    {
      id: 'elevenlabs',
      name: 'ElevenLabs',
      state: 'Running',
      tools: 'all agents',
      service: 'ElevenLabs',
    },
  ],
} as PluginInstructionSource

const SPEAK = 'mcp__plugin-elevenlabs__speak'
const scope = (grants?: Asked['scope']['grants']): Asked['scope'] => ({
  paths: [],
  networkHosts: [],
  persistence: 'always',
  amendments: [],
  availableDecisions: ['allow', 'allow_always', 'deny'],
  underDisclosed: false,
  ...(grants && { grants }),
})
const asks = (more: Partial<Asked>): Asked => ({
  type: 'permission_request',
  id: 'req_1',
  kind: 'command',
  action: SPEAK,
  detail: '{"text":"Good morning"}',
  scope: scope(),
  ...more,
})
const mcpToolCall = (server: string, tool: string) => ({ server, tool, parameters: [] })
const saidOf = (event: RuntimeEvent) =>
  event.type === 'permission_request' ? event.toolSaid : undefined

it.each([
  { provider: 'claude', asked: asks({}), said: 'Speak, with ElevenLabs' },
  {
    provider: 'claude',
    asked: asks({ action: 'mcp__plugin-elevenlabs__choose_voice' }),
    said: 'Choose voice, with ElevenLabs',
  },
  {
    provider: 'codex',
    asked: asks({ action: 'speak', mcpToolCall: mcpToolCall('plugin-elevenlabs', 'speak') }),
    said: 'Speak, with ElevenLabs',
  },
  {
    provider: 'opencode',
    asked: asks({ mcpToolCall: mcpToolCall('plugin-elevenlabs', 'speak') }),
    said: 'Speak, with ElevenLabs',
  },
  {
    provider: 'claude',
    asked: asks({ action: 'mcp__linear__create-issue' }),
    said: 'Create issue, with linear',
  },
  {
    provider: 'claude',
    asked: asks({ action: 'mcp__plugin-gone__speak' }),
    said: 'Speak, with plugin-gone',
  },
] as const)('$provider: $asked.action is said as “$said”', ({ provider, asked, said }) => {
  expect(saidOf(eventInWords(provider, asked, plugins))).toBe(said)
})

it.each([
  { what: 'a command', provider: 'claude', asked: asks({ action: 'Bash', asks: 'run-a-command' }) },
  { what: 'a tool of the provider', provider: 'claude', asked: asks({ action: 'TodoWrite' }) },
  {
    what: 'a command that wants to reach a host',
    provider: 'codex',
    asked: asks({
      action: 'run my__script',
      scope: { ...scope(), networkHosts: ['example.com'] },
    }),
  },
  {
    what: 'a call whose tool is not named',
    provider: 'codex',
    asked: asks({ action: '', mcpToolCall: mcpToolCall('linear', '') }),
  },
] as const)('$what stays as it is', ({ provider, asked }) => {
  expect(eventInWords(provider, asked, plugins)).toBe(asked)
})

it('what an answer grants is the same rule, with the words beside it', () => {
  const claudes = { kind: 'tool', tool: SPEAK } as const
  const codexs = {
    kind: 'tool',
    tool: 'speak',
    server: 'plugin-elevenlabs',
    listedAs: SPEAK,
  } as const
  const others: [Rule, Rule, Rule] = [
    { kind: 'tool', tool: 'Bash', content: 'make build *' },
    { kind: 'directory', path: '/work' },
    { kind: 'command-prefix', prefix: ['git'] },
  ]
  const grants: NonNullable<Asked['scope']['grants']> = {
    allow_for_session: [claudes, others[0], others[1]],
    allow_all_for_session: [codexs],
    allow_always: [claudes, codexs, others[2]],
    alwaysFile: '/work/.claude/settings.local.json',
    alwaysFor: 'this-folder',
  }
  const asked = asks({ scope: scope(grants) })
  const before = structuredClone(asked)
  const said = 'Speak, with ElevenLabs'
  expect(eventInWords('claude', asked, plugins)).toEqual({
    ...before,
    toolSaid: said,
    scope: {
      ...before.scope,
      grants: {
        ...grants,
        allow_for_session: [{ ...claudes, said }, others[0], others[1]],
        allow_all_for_session: [{ ...codexs, said }],
        allow_always: [{ ...claudes, said }, { ...codexs, said }, others[2]],
      },
    },
  })
  expect(asked, 'the provider’s own question is not touched').toEqual(before)
})

it('the list of kept rules has the words of the question, and every rule as it is kept', () => {
  const kept: KeptRules = {
    ...providerRecord(() => []),
    claude: [
      {
        file: '/work/.claude/settings.local.json',
        rules: [
          { kept: SPEAK, rule: { kind: 'tool', tool: SPEAK } },
          { kept: 'mcp__linear__*', rule: { kind: 'tool', tool: 'mcp__linear__*' } },
          { kept: 'Bash(git *)', rule: { kind: 'tool', tool: 'Bash', content: 'git *' } },
        ],
      },
      { file: '/work/broken.json', rules: [], unreadable: 'it is not JSON' },
    ],
  }
  const before = structuredClone(kept)
  const listed = keptInWords(kept, plugins)
  expect(
    listed.claude[0]?.rules.map(({ rule }) => ('said' in rule ? rule.said : undefined)),
  ).toEqual(['Speak, with ElevenLabs', 'Every tool, with linear', undefined])
  const withoutWords = JSON.parse(
    JSON.stringify(listed, (key, value: unknown) => (key === 'said' ? undefined : value)),
  ) as unknown
  expect(withoutWords).toEqual(before)
  expect(kept).toEqual(before)
})

const calls = (name: string): RuntimeEvent => ({ type: 'tool_call', id: 'c1', name, summary: '{}' })

it.each(['claude', 'codex'] as const)(
  '%s: a call goes by the words of its question',
  (provider) => {
    const said = eventInWords(provider, calls(SPEAK), plugins)
    expect(said).toEqual({ ...calls(SPEAK), toolSaid: 'Speak, with ElevenLabs' })
    const doing = new BeingDoneTracker(0)
    doing.observe(said, 1)
    expect(doing.current.told).toMatchObject({ detail: 'Speak, with ElevenLabs' })
  },
)

it.each(['Bash', 'mcp__brobot__update_work'])('a call to %s keeps its name', (name) => {
  const called = calls(name)
  expect(eventInWords('claude', called, plugins)).toBe(called)
})

it('the list of plugins is read once for a name, and again for one it lacks', () => {
  let reads = 0
  const counting = {
    instructionCatalogue: () => (reads++, plugins.instructionCatalogue()),
  }
  for (let n = 0; n < 3; n++) eventInWords('claude', calls(SPEAK), counting)
  expect(reads).toBe(1)
  eventInWords('claude', calls('mcp__linear__create_issue'), counting)
  expect(reads, 'another server is no plugin').toBe(1)
  eventInWords('claude', calls('mcp__plugin-gone__speak'), counting)
  expect(reads).toBe(2)
})
