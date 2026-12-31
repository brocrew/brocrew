import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick, reactive } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { applyEvent } from '../../src/renderer/src/lib/transcript'
import { mount, paneProps, record, windowCleanup } from './harness'

/** A question about a file shows the lines the agent wants to change, on every screen. */

afterEach(windowCleanup())

type Asked = Extract<TranscriptEvent, { type: 'permission_request' }>
type Files = NonNullable<Asked['fileChanges']>

const PATH = '/Users/fern/Documents/bakery-website/opening-hours.md'

async function asks(files: Files, screen: 'window' | 'phone', more: Partial<Asked> = {}) {
  const talk = reactive(record([{ type: 'status', state: 'working' } as TranscriptEvent]))
  const phone = screen === 'phone'
  const m = mount(ConversationPane, paneProps({ record: talk, touch: phone }), {
    width: phone ? 390 : 900,
    height: phone ? 640 : 800,
  })
  applyEvent(talk.transcript, {
    type: 'permission_request',
    id: 'req_1',
    kind: 'file',
    asks: 'change-files',
    action: 'Edit',
    detail: files.map(({ path }) => path).join('\n'),
    fileChanges: files,
    scope: {
      cwd: '/Users/fern/Documents/bakery-website',
      paths: files.map(({ path }) => path),
      networkHosts: [],
      persistence: 'session',
      amendments: [],
      availableDecisions: ['allow', 'deny', 'cancel'],
      underDisclosed: false,
    },
    ...more,
  } as unknown as TranscriptEvent)
  applyEvent(talk.transcript, { type: 'status', state: 'waiting_permission' } as TranscriptEvent)
  await nextTick()
  const text = (cy: string) =>
    m.host.querySelector(`[data-cy="${cy}"]`)?.textContent?.trim() ?? null
  return { m, text }
}

describe.each(['window', 'phone'] as const)('on a %s', (screen) => {
  it('a small change: its file, and each line removed and added', async () => {
    const { m, text } = await asks(
      [{ path: PATH, status: 'modified', lines: ' # Hours\n \n-nine\n+eight' }],
      screen,
    )
    expect(text('permission-wants')).toBe('BroBot wants to change a file')
    expect(text('permission-one-file')).toContain(PATH)
    expect([...m.host.querySelectorAll('.dl')].map((one) => one.className)).toEqual([
      'dl ctx',
      'dl ctx',
      'dl del',
      'dl add',
    ])
    // The empty line between them stands there too.
    const heights = [...m.host.querySelectorAll('.dl')].map((one) => one.clientHeight)
    expect(new Set(heights).size).toBe(1)
    await expect.poll(() => m.q('permission-detail').style.maxHeight).toBe('none')
    expect(text('cut-text-more')).toBeNull()
    expect(text('permission-detail-omitted')).toBeNull()
  })

  it('a long one is counted, also what the question does not hold, and opens whole', async () => {
    const lines = Array.from({ length: 400 }, (_, at) => `+line ${String(at + 1)}`).join('\n')
    const { m, text } = await asks(
      [{ path: PATH, status: 'modified', lines, linesOmitted: 1234 }],
      screen,
    )
    await expect.poll(() => m.all('cut-text-end')).toHaveLength(1)
    const box = m.q('permission-detail')
    const [start, end] = [box, m.q('cut-text-end')].map((one) =>
      Math.round(one.clientHeight / parseFloat(getComputedStyle(one).lineHeight)),
    )
    const missing = Number(/Show ([\d,]+) more/.exec(text('cut-text-more')!)![1]!.replace(',', ''))
    expect(start! + end! + missing).toBe(400)
    expect(text('permission-detail-omitted')).toContain(
      `${(1234).toLocaleString()} more characters`,
    )
    m.q('cut-text-more').click()
    await nextTick()
    expect(box.scrollHeight).toBe(box.clientHeight)
    expect(box.querySelectorAll('.dl')).toHaveLength(400)
  })
})

it.each([
  ['added', '+new', 'make a new file', null, 'new'],
  ['added', '', 'make a new file', 'An empty file.', null],
  ['replaced', '+one\n+two', 'change a file', 'Replaces the file that is there.', 'one\ntwo'],
  ['replaced', '', 'change a file', 'Replaces the file that is there with an empty one.', null],
  ['touched', '+new', 'write a file', null, 'new'],
  ['deleted', undefined, 'delete a file', null, null],
] as const)('a file %s with %j', async (status, lines, wants, says, whole) => {
  const { text } = await asks(
    [{ path: PATH, status, ...(lines === undefined ? {} : { lines }) }],
    'window',
  )
  expect(text('permission-wants')).toBe(`BroBot wants to ${wants}`)
  expect(text('permission-file-says')).toBe(says)
  expect(text('permission-detail')).toBe(whole)
})

it('an edit made everywhere says so, and a sign nobody sees stands there by its number', async () => {
  const { text } = await asks(
    [{ path: PATH, status: 'modified', lines: '-a\n+b\u202e', everywhere: true }],
    'window',
  )
  expect(text('permission-file-says')).toBe('Everywhere it stands in the file.')
  expect(text('permission-detail')).toContain('⟨U+202E⟩')
})

it('several files stand each under its name, with what happens to it', async () => {
  const { m, text } = await asks(
    [
      { path: '/w/a', status: 'modified', lines: '@@ -2,1 +2,1 @@\n-a\n+b' },
      { path: '/w/c', status: 'deleted' },
      { path: '/w/e', status: 'renamed', oldPath: '/w/d', takesItsPlace: true },
    ],
    'window',
  )
  expect(text('permission-wants')).toBe('BroBot wants to change 2 files and delete one')
  expect(
    [...m.host.querySelectorAll('[data-cy="permission-file"] .name')].map((one) =>
      one.textContent?.trim(),
    ),
  ).toEqual([
    'Delete: /w/c',
    'Change: /w/a',
    'Rename: /w/e (from /w/d), replaces the file that is there',
  ])
})

it('a question without the lines, as an older one is, stays as it was', async () => {
  const { text } = await asks([{ path: PATH, status: 'modified' }], 'window', {
    fileChanges: undefined,
  })
  expect(text('permission-wants')).toBe('BroBot wants to change files')
  expect(text('permission-detail')).toBe(PATH)
})

it('changes that stand apart in the file are kept apart, each with its line', async () => {
  const { m } = await asks(
    [
      {
        path: PATH,
        status: 'modified',
        lines:
          '@@ -3,1 +3,1 @@\n-nine\n+eight\n@@ -40,0 +40,1 @@\n+closed\n@@ -51,1 +52,0 @@\n-gone',
      },
    ],
    'window',
  )
  const rows = [...m.host.querySelectorAll('.dl')].map((one) =>
    [...one.children]
      .map((part) => part.textContent?.trim())
      .filter(Boolean)
      .join(' '),
  )
  expect(rows).toEqual([
    'Line 3',
    '3 − nine',
    '3 + eight',
    'Line 40',
    '40 + closed',
    'Line 51',
    '51 − gone',
  ])
})

it.each([
  [['deleted', 'deleted'], 'delete 2 files'],
  [['added', 'deleted'], 'make a new file and delete one'],
  [['added', 'added', 'deleted', 'deleted', 'deleted'], 'make 2 new files and delete 3'],
  [['renamed', 'modified'], 'change 2 files'],
] as const)('%j are said in the title', async (all, wants) => {
  const { text } = await asks(
    all.map((status, at) => ({ path: `/w/${String(at)}`, status })),
    'window',
  )
  expect(text('permission-wants')).toBe(`BroBot wants to ${wants}`)
})

it('a deletion is seen beside a long change, without a press', async () => {
  const lines = Array.from({ length: 300 }, (_, at) => `+line ${String(at + 1)}`).join('\n')
  const { m, text } = await asks(
    [
      { path: '/w/long', status: 'modified', lines },
      { path: '/w/gone', status: 'deleted' },
    ],
    'window',
  )
  await expect.poll(() => text('cut-text-more')).toContain('more lines')
  const name = m.host.querySelector('[data-cy="permission-detail"] .name')!
  expect(name.textContent).toContain('Delete: /w/gone')
  const box = m.q('permission-detail').getBoundingClientRect()
  expect(name.getBoundingClientRect().bottom).toBeLessThanOrEqual(box.bottom)
})

it('a plus sign after a line sign of another kind stays in the text', async () => {
  const { text } = await asks([{ path: PATH, status: 'added', lines: '+a\u2028+b' }], 'window')
  expect(text('permission-detail')).toContain('+b')
})
