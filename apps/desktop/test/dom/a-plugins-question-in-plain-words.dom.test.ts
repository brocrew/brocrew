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
const OPEN_TAB = 'Open tab, with Chrome'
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

const WAITS = { type: 'status', state: 'waiting_permission' } as TranscriptEvent
async function asks(more: object, touch = false, next = WAITS) {
  const request = { type: 'permission_request', id: 'req_1', kind: 'command', ...more } as Asked
  const m = mount(ConversationPane, paneProps({ record: record([request, next]), touch }), {
    width: touch ? 390 : 1000,
    height: 900,
  })
  await nextTick()
  const text = (name: string) => m.all(name)[0]?.textContent?.trim() ?? null
  const card = m.q('permission-card')
  const details = m.all('permission-details')[0]?.textContent ?? ''
  const outside = () => card.textContent!.replace(details, '')
  return { m, text, outside }
}

/** A question with the words the app puts to it: a tool's in every one, a plugin's where it has them. */
const inWords = <Q extends { readonly scope: { readonly grants: object } }>(
  asked: Q,
  said = OPEN_TAB,
) => ({
  ...asked,
  toolSaid: said,
  scope: {
    ...asked.scope,
    grants: Object.fromEntries(
      Object.entries(asked.scope.grants).map(([name, value]: [string, unknown]) => [
        name,
        Array.isArray(value) ? value.map((one: object) => ({ ...one, said })) : value,
      ]),
    ),
  },
})

const WORDS = { wantsTo: 'open a page in Chrome' }
it.each([
  { who: 'Claude', asked: claudes, touch: false },
  { who: 'Claude, on a phone', asked: claudes, touch: true },
  { who: 'Codex', asked: codexs, touch: false },
  { who: 'Codex, on a phone', asked: codexs, touch: true },
])('$who: the title is plain, and what is asked stays below it', async ({ asked, touch }) => {
  const { text, outside } = await asks({ ...inWords(asked), ...WORDS }, touch)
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
  const { text } = await asks({ ...inWords(asked), ...WORDS })
  expect(text(`permission-does-${wide}`)).toContain(
    'In this conversation, every time without asking: Open tab, with Chrome.',
  )
  expect(text('permission-does-allow_always')).toBe(
    'From now on for BroBot, every time without asking: Open tab, with Chrome.',
  )
  expect(text('permission-always-keeps'), 'Details have the exact rule').toContain('open_tab')
})

it('in a folder, Always allow says that it is for the folder', async () => {
  const { scope } = claudes
  const here = { ...scope, grants: { ...scope.grants, alwaysFor: 'this-folder' } }
  const { text } = await asks(inWords({ ...claudes, scope: here }))
  expect(text('permission-does-allow_always')).toBe(
    'From now on in this folder, every time without asking: Open tab, with Chrome.',
  )
})

it.each([
  { who: 'Claude', asked: claudes },
  { who: 'Codex', asked: codexs },
])('$who: a tool without words of its own goes by its readable name', async ({ asked }) => {
  const { text, outside } = await asks(inWords(asked, 'Create issue, with linear'))
  expect(text('permission-wants')).toBe('BroBot wants to use a tool: Create issue, with linear')
  expect(outside(), 'what is asked stays in sight').toContain(PAGE.url)
  expect(text('permission-own-tool')).toBe(asked.action)
  // Only a plugin's own words say more than the provider's sentence.
  expect(text('permission-summary')).toBe('summary' in asked ? asked.summary : null)
})

it.each([
  {
    called: 'with words to speak',
    detail: '{"text":"Good morning"}',
    more: ' · {"text":"Good morning"}',
  },
  { called: 'with nothing', detail: CLAUDES, more: '' },
])('called $called, the answered line has the readable name', async ({ detail, more }) => {
  const approved = {
    type: 'user_decision',
    requestId: 'req_1',
    outcome: 'allow',
    by: { who: 'a-person' },
  } as TranscriptEvent
  const { text } = await asks(inWords({ ...claudes, detail }), false, approved)
  expect(text('permission-what')).toBe(`Open tab, with Chrome${more}`)
})

it('a tool called with nothing is said by its title alone', async () => {
  const name = 'mcp__plugin-chrome__list_tabs'
  const { m, text } = await asks({
    ...inWords({ ...claudes, action: name, detail: name }, 'List tabs, with Chrome'),
    ...WORDS,
  })
  expect(m.all('permission-detail')).toHaveLength(0)
  expect(text('permission-own-tool')).toBe(name)
  m.unmount()
  const { mcpToolCall } = codexs
  const codex = await asks({
    ...inWords(codexs, 'List tabs, with Chrome'),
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

const called = (id: string, name: string, toolSaid?: string) =>
  ({ type: 'tool_call', id, name, summary: '{}', ...(toolSaid && { toolSaid }) }) as TranscriptEvent
const answered = (id: string) =>
  ({ type: 'tool_result', id, summary: 'Done.', ok: true }) as TranscriptEvent
const WORKING = { type: 'status', state: 'working' } as TranscriptEvent

async function shows(events: TranscriptEvent[]) {
  const m = mount(ConversationPane, paneProps({ record: record(events) }), {
    width: 1000,
    height: 900,
  })
  await nextTick()
  return m
}

it('the row of the call has the same name, and the exact one inside', async () => {
  const running = await shows([WORKING, called('c1', CLAUDES, OPEN_TAB)])
  expect(running.q('tool-toggle-tool_1').textContent).toContain(OPEN_TAB)
  expect(running.q('transcript-working').textContent).toContain(`running ${OPEN_TAB}`)
  expect(running.q('tool-called').textContent).toBe(CLAUDES)
  running.unmount()
  const done = await shows([called('c1', CLAUDES, OPEN_TAB), answered('c1')])
  expect(done.q('tool-run-head').textContent?.trim()).toBe(OPEN_TAB)
  expect(done.q('transcript').textContent).not.toContain('mcp__')
  done.q('tool-run-toggle').click()
  await nextTick()
  expect(done.q('tool-called').textContent).toBe(CLAUDES)
})

it('several calls on one line stay apart, and one from before the words keeps its name', async () => {
  const names = async (events: TranscriptEvent[]) => {
    const m = await shows(events)
    const text = m.q('tool-run-detail').textContent?.trim()
    m.unmount()
    return text
  }
  const search = [called('c1', 'ToolSearch'), answered('c1')]
  expect(await names([...search, called('c2', CLAUDES, OPEN_TAB), answered('c2')])).toBe(
    `· ToolSearch; ${OPEN_TAB}`,
  )
  expect(await names([...search, called('c2', CLAUDES), answered('c2')])).toBe(
    `· ToolSearch, ${CLAUDES}`,
  )
})
