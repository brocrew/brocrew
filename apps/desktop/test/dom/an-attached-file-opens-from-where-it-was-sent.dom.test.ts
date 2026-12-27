import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { page } from 'vitest/browser'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { screenFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import type { KeptFile, ResourceReading } from '../../src/shared/runtime-ipc'
import { drawnReady } from './drawn'
import { expandAgentCards, META, mount, paneProps, record, unmountAll } from './harness'
import { kept } from './work-card-files.fixture'

/**
 * A file sent between agents opens from the words it came with. The lines the app puts under those
 * words are for the agent; a person sees the words, and each file as a row.
 */

afterEach(async () => {
  unmountAll()
  screenFacts().update({ treeFiles: null })
  await page.viewport(1200, 808)
})

const id = (letter: string) => 'res_' + letter.repeat(32)
const PLAN = kept({ resourceId: id('a'), label: 'W1.4', role: 'made', title: 'The plan' })
const CARRIED =
  `Here is the plan. The full text is attached as ${id('b')}: read it with read_document.\n\n` +
  `Read plan.md with read_document using ${id('a')}.\n` +
  `Read stall.png with read_document using ${id('c')}.`
const THREE = [
  ['Full text', id('b')],
  ['The plan', id('a')],
  ['stall.png', id('c')],
]
const FROM = { relayedFrom: 'sess_ayo', relayedFromProfile: 'ayo' }
const call = (tool: string, input: object, answer: string, between: object[] = []) => [
  {
    type: 'tool_inventory',
    naming: { prefix: 'mcp__', separator: '__' },
    declared: { server: 'brobot', tools: [{ name: tool, description: '', parameters: [] }] },
    published: null,
  },
  { type: 'tool_call', id: 'c1', name: `mcp__brobot__${tool}`, summary: JSON.stringify(input) },
  ...between,
  { type: 'tool_result', id: 'c1', ok: true, summary: answer },
]

const said = (el: Element | undefined): string =>
  (el?.textContent ?? '').replace(/\s+/g, ' ').trim()

async function pane(events: object[], files: readonly KeptFile[] = [PLAN]) {
  screenFacts().update({
    treeFiles: { conversation: META.sessionId, files, answered: true },
  })
  await page.viewport(1200, 808)
  const read = vi.fn(async (resourceId: string): Promise<ResourceReading> => ({
    ok: true,
    form: 'markdown',
    resourceId,
    name: 'file.md',
    path: '/fictional/file.md',
    text: '# A file',
    bytes: 8,
  }))
  const props = paneProps({
    record: record(events as TranscriptEvent[]),
    held: [],
    onReadResource: read,
  })
  const m = mount(ConversationPane, props, { width: 1180, height: 780 })
  await drawnReady()
  await expandAgentCards(m)
  return { m, read }
}

it.each([
  {
    who: 'the one who gets a message',
    words: 'relayed-message',
    events: [{ type: 'user_turn', text: CARRIED, ...FROM }],
  },
  {
    who: 'the one who gets it later',
    words: 'queued-message',
    events: [{ type: 'message_queued', messageId: 'msg_1', kind: 'work', text: CARRIED, ...FROM }],
  },
  {
    who: 'the one who sent it',
    words: 'outgoing-message',
    events: call('message_agent', { agent: 'sess_ayo', text: 'Here is the plan.' }, 'Delivered.', [
      {
        type: 'message_sent',
        to: 'sess_ayo',
        toProfile: 'ayo',
        kind: 'note',
        delivery: 'sent',
        text: CARRIED,
      },
    ]),
  },
])('$who opens each file from it', async ({ events, words }) => {
  const { m, read } = await pane(events)
  expect(said(m.q(words))).toBe('Here is the plan.')
  const rows = m.all('file-row')
  expect(rows.map((row) => [said(row.querySelector('.title')!), row.dataset.document])).toEqual(
    THREE,
  )
  for (const row of rows) row.click()
  await nextTick()
  expect(read.mock.calls.map(([one]) => one)).toEqual(THREE.map(([, one]) => one))
})

it('an answer between agents opens the files it brought', async () => {
  const text =
    'Ayo answered the question you asked, quoting req_1.\n\nYou asked: Which plan?\n\n' +
    `  answer: This one\n\nRead plan.md with read_document using ${id('a')}.`
  const answeredQuestion = { requestId: 'req_1', answeredBy: 'sess_ayo', answer: 'This one' }
  const { m, read } = await pane([{ type: 'user_turn', text, answeredQuestion, ...FROM }])
  expect(said(m.q('relayed-message'))).not.toContain('read_document')
  m.q('file-row').click()
  await nextTick()
  expect(read).toHaveBeenCalledExactlyOnceWith(id('a'))
})

it('a new brief and work taken on list the files they brought', async () => {
  const brief = kept({ resourceId: id('d'), label: 'W1.4', title: 'New rules' })
  const input = kept({ resourceId: id('e'), label: 'W1.5', title: 'Old report' })
  const files = [PLAN, brief, input]
  const rebriefed = await pane(
    [
      ...call(
        'update_work',
        { piece: 'W1.4', brief: 'Please use these rules.' },
        `Done. Kept: ${id('d')}.`,
        [
          {
            type: 'work_sent',
            as: 'rebriefed',
            piece: 'work_4',
            label: 'W1.4',
            to: 'sess_ayo',
            title: 'Costs',
            brief: 'Please use these rules.',
          },
        ],
      ),
    ],
    files,
  )
  expect(rebriefed.m.all('file-row').map((row) => row.dataset.document)).toEqual([id('d')])
  unmountAll()
  const took = await pane(
    call(
      'take_on_work',
      { title: 'A report', brief: 'As last year.' },
      'Took on W1.5 under W1 for the person.',
    ),
    files,
  )
  expect(took.m.all('file-row').map((row) => row.dataset.document)).toEqual([id('e')])
})

it('the notice of added files lists them', async () => {
  const text =
    `BroBot added files to W1.4 · Costs. Its new inputs: ${id('c')} (stall.png). ` +
    'Read one with read_document.'
  const { m, read } = await pane([
    { type: 'user_turn', attribution: 'app_authored', appNotice: 'inputs-added-to-a-piece', text },
  ])
  expect(said(m.q('app-notice-message'))).toBe('BroBot added files to W1.4 · Costs.')
  m.q('file-row').click()
  await nextTick()
  expect(read).toHaveBeenCalledExactlyOnceWith(id('c'))
})

it('a file kept with an update of work opens from the call that kept it', async () => {
  const { m, read } = await pane(
    call('update_work', { resources: ['/tmp/plan.md'] }, `Updated W1. Kept: ${id('a')}.`),
  )
  m.all('tool-run-toggle')[0]?.click()
  await nextTick()
  if (m.all('open-the-document').length === 0) m.q('tool-entry').querySelector('button')!.click()
  await nextTick()
  m.q('open-the-document').click()
  await nextTick()
  expect(read).toHaveBeenCalledExactlyOnceWith(id('a'))
})

it('a file sent by someone without a task opens at its path', async () => {
  const path = `/fictional/resources/sent/${'0'.repeat(64)}/plan.md`
  const { m } = await pane([
    { type: 'user_turn', text: `Here it is.\n\nRead the file ${path}.`, ...FROM },
  ])
  expect(said(m.q('relayed-message'))).toBe('Here it is.')
  expect(said(m.q('file-row'))).toBe('plan.md')
  expect(m.q('file-row').tagName).toBe('BUTTON')
})
