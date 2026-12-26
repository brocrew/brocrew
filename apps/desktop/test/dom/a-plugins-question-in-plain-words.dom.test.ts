import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { afterEach, expect, it } from 'vitest'
import { nextTick } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { mount, paneProps, record, windowCleanup } from './harness'

/**
 * A question about a plugin's tool says in the plugin's words what the agent wants. What exactly is
 * asked stays in sight below, and the tool's own name under Details.
 */

afterEach(windowCleanup())

type Asked = Extract<TranscriptEvent, { type: 'permission_request' }>
const PAGE = { profile: 'shop', url: 'https://example.com/bakery' }
const CLAUDES = 'mcp__plugin-chrome__open_tab'
const claudes = {
  action: CLAUDES,
  detail: JSON.stringify(PAGE),
  scope: {
    paths: [],
    networkHosts: [],
    persistence: 'session',
    amendments: [],
    grants: {
      allow_for_session: [{ kind: 'tool', tool: CLAUDES }],
      allow_always: [{ kind: 'tool', tool: CLAUDES }],
      alwaysFor: 'this-agent',
    },
    availableDecisions: ['allow', 'allow_for_session', 'allow_always', 'deny', 'cancel'],
  },
}
const rule = { kind: 'tool', tool: 'open_tab', server: 'plugin-chrome' }
const codexs = {
  action: 'open_tab',
  detail: `open_tab ${JSON.stringify(PAGE)}`,
  summary: 'Allow the plugin-chrome MCP server to run tool "open_tab"?',
  mcpToolCall: {
    server: 'plugin-chrome',
    tool: 'open_tab',
    parameters: Object.entries(PAGE).map(([name, value]) => ({ name, value })),
    listsTheWholeCall: true,
  },
  scope: {
    ...claudes.scope,
    grants: { allow_all_for_session: [rule], allow_always: [rule], alwaysFor: 'this-agent' },
    availableDecisions: ['allow', 'allow_all_for_session', 'allow_always', 'deny', 'cancel'],
  },
}

async function asks(more: object, touch = false) {
  const request = { type: 'permission_request', id: 'req_1', kind: 'command', ...more } as Asked
  const waits = { type: 'status', state: 'waiting_permission' } as TranscriptEvent
  const m = mount(ConversationPane, paneProps({ record: record([request, waits]), touch }), {
    width: touch ? 390 : 1000,
    height: 900,
  })
  await nextTick()
  const text = (name: string) => m.all(name)[0]?.textContent?.trim() ?? null
  const card = m.q('permission-card')
  const details = m.q('permission-details')
  const outside = () => card.textContent!.replace(details.textContent!, '')
  return { m, text, outside }
}

const WORDS = { wantsTo: 'open a page in Chrome' }
it.each([
  { who: 'Claude', asked: claudes, touch: false },
  { who: 'Claude, on a phone', asked: claudes, touch: true },
  { who: 'Codex', asked: codexs, touch: false },
  { who: 'Codex, on a phone', asked: codexs, touch: true },
])('$who: the title is plain, and what is asked stays below it', async ({ asked, touch }) => {
  const { text, outside } = await asks({ ...asked, ...WORDS }, touch)
  expect(text('permission-wants')).toBe('BroBot wants to open a page in Chrome')
  expect(outside()).toContain(PAGE.url)
  expect(outside()).toContain(PAGE.profile)
  expect(outside(), 'the technical name is only under Details').not.toContain('open_tab')
  expect(text('permission-own-tool')).toBe(asked.action)
  // Whose tool it is: Claude's name says it, Codex names the server beside it.
  expect(text('permission-own-server')).toBe(asked === codexs ? 'plugin-chrome' : null)
})

it.each([
  { who: 'Claude', asked: claudes, wide: 'allow_for_session' },
  { who: 'Codex', asked: codexs, wide: 'allow_all_for_session' },
])('$who: the wider answers say what they cover without the name', async ({ asked, wide }) => {
  const { text } = await asks({ ...asked, ...WORDS })
  expect(text(`permission-${wide}`)).toContain('In this conversation: every call to this tool.')
  expect(text('permission-allow_always')).toContain('every call to this tool')
})

it('a tool called with nothing is said by its title alone', async () => {
  const name = 'mcp__plugin-chrome__list_tabs'
  const { m, text } = await asks({ ...claudes, action: name, detail: name, ...WORDS })
  expect(m.all('permission-detail')).toHaveLength(0)
  expect(text('permission-own-tool')).toBe(name)
  m.unmount()
  const { mcpToolCall } = codexs
  const codex = await asks({
    ...codexs,
    detail: 'list_tabs {}',
    mcpToolCall: { ...mcpToolCall, parameters: [] },
    ...WORDS,
  })
  expect(codex.m.all('permission-mcp-call')).toHaveLength(0)
  expect(codex.m.all('permission-detail')).toHaveLength(0)
})

it('without the plugin’s words, each question is as it was', async () => {
  const claude = await asks(claudes)
  expect(claude.text('permission-wants')).toBe('Frozen until you answer')
  expect(claude.text('permission-action')).toBe(CLAUDES)
  claude.m.unmount()
  const codex = await asks(codexs)
  expect(codex.text('permission-wants')).toBe('BroBot wants to use a tool of plugin-chrome')
  expect(codex.text('permission-mcp-tool')).toBe('open_tab')
  expect(codex.text('permission-summary')).toBe(codexs.summary)
  expect(codex.text('permission-allow_all_for_session')).toContain(
    'every open_tab call on plugin-chrome',
  )
})
