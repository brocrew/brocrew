import { afterEach, expect, it, vi } from 'vitest'
import { AsyncQueue } from '../../../packages/runtime/src/internal/async-queue'
import type { AgentRuntime, RuntimeEvent, SessionHandle } from '@brobot2/runtime'
import type { ProviderConnection } from '@brobot2/shared'
import { WANTS_TO_META } from '../../../plugins/shared/tool-dispatch'
import { runtimePluginAttachments } from '../src/main/runtime/plugin-runtime'
import { pluginProviderFixture } from './fixtures/plugin-provider-fixture'

/**
 * A plugin says in its tool list what each tool does, and a permission question carries those words,
 * whichever provider asks. The plugin here is a real one of made-up content, behind its real route.
 */

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})

type Asked = Extract<RuntimeEvent, { type: 'permission_request' }>
type Provider = 'claude' | 'codex' | 'opencode'
/** The same call, as each provider's adapter names it. */
const CALLED: Readonly<Record<Provider, Partial<Asked>>> = {
  claude: { action: 'mcp__plugin-fern__echo' },
  codex: { action: 'echo', mcpToolCall: { server: 'plugin-fern', tool: 'echo', parameters: [] } },
  opencode: {
    action: 'plugin-fern_echo',
    mcpToolCall: { server: 'plugin-fern', tool: 'echo', parameters: [] },
  },
}
const asks = (id: string, more: Partial<Asked>) =>
  ({ type: 'permission_request', id, kind: 'command', detail: 'fern', scope: {}, ...more }) as Asked

/** A conversation with the plugin attached; what its provider emits, and what the app gets. */
async function conversation(provider: Provider, note: Record<string, unknown> | undefined) {
  const plugin = await pluginProviderFixture({
    ...(note === undefined ? {} : { toolMetadata: { _meta: note } }),
  })
  cleanup.push(() => plugin.close())
  const { server } = await plugin.route('fictional-caller')
  const emitted = new AsyncQueue<RuntimeEvent>()
  const handle = {
    ref: null,
    status: () => 'idle',
    events: () => emitted,
    close: async () => emitted.close(),
  } as unknown as SessionHandle
  const raw = { provider, start: async () => handle } as unknown as AgentRuntime
  const read = vi.fn(async () => ({ revision: '1', servers: [server] }))
  const attach = runtimePluginAttachments(
    () =>
      ({
        store: { agentIdentityOf: () => undefined },
        pluginAttachments: { agent: () => ({ read, close: async () => {} }) },
      }) as unknown as ReturnType<Parameters<typeof runtimePluginAttachments>[0]>,
    () => 'W1',
  )
  const runtime = attach(raw, { provider } as ProviderConnection, null, 'sess_1')
  expect(runtime).not.toBe(raw)
  const session = await runtime.start({ cwd: '/w', providerHome: '/h' })
  cleanup.push(() => session.close())
  const got: RuntimeEvent[] = []
  void (async () => {
    for await (const event of session.events()) got.push(event)
  })()
  return { emitted, got, server }
}

it.each(['claude', 'codex', 'opencode'] as const)('%s: the question says it', async (provider) => {
  const { emitted, got } = await conversation(provider, { [WANTS_TO_META]: 'greet a fern' })
  const asked = asks('one', CALLED[provider])
  emitted.push(asked)
  await vi.waitFor(() => expect(got).toHaveLength(1))
  expect(got[0]).toEqual({ ...asked, wantsTo: 'greet a fern' })
})

it.each([
  { when: 'a plugin from before says nothing', note: undefined },
  { when: 'the words are no words', note: { [WANTS_TO_META]: 7 } },
  { when: 'the words are more than a line', note: { [WANTS_TO_META]: 'greet\na fern' } },
  { when: 'the words are too long for a title', note: { [WANTS_TO_META]: 'a'.repeat(81) } },
])('the question stays as it is where $when', async ({ note }) => {
  const { emitted, got } = await conversation('claude', note)
  const asked = asks('one', CALLED.claude)
  emitted.push(asked)
  await vi.waitFor(() => expect(got).toEqual([asked]))
})

it('questions about anything else stay as they are, and all keep their order', async () => {
  const { emitted, got } = await conversation('claude', { [WANTS_TO_META]: 'greet a fern' })
  const events = [
    asks('command', { action: 'Bash', asks: 'run-a-command' }),
    asks('other-server', { action: 'mcp__other__echo' }),
    asks('other-tool', { action: 'mcp__plugin-fern__unknown' }),
    asks('plugin', CALLED.claude),
    { type: 'request_resolved', id: 'plugin' } as RuntimeEvent,
  ]
  for (const event of events) emitted.push(event)
  await vi.waitFor(() => expect(got).toHaveLength(events.length))
  expect(got).toEqual(
    events.map((event) =>
      'id' in event && event.type === 'permission_request' && event.id === 'plugin'
        ? { ...event, wantsTo: 'greet a fern' }
        : event,
    ),
  )
})
