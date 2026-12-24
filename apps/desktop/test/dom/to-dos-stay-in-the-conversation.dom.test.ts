import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { settleTicks } from '../helpers/test-timing'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick, reactive } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import WorkWaits from '../../src/renderer/src/components/WorkWaits.vue'
import { usePersonsQueue } from '../../src/renderer/src/lib/persons-queue'
import { applyEvent, markRequestFailed } from '../../src/renderer/src/lib/transcript'

import { mount, paneProps, record, unmountAll } from './harness'

const queue = usePersonsQueue()
const TEXT = 'Check the sample report and confirm its title.'
const events: TranscriptEvent[] = [
  {
    type: 'tool_inventory',
    naming: { prefix: 'mcp__', separator: '__' },
    declared: {
      server: 'brobot',
      tools: [{ name: 'request_action', description: '', parameters: [] }],
    },
    published: null,
  } as unknown as TranscriptEvent,
  { type: 'user_turn', text: 'Prepare the sample report.' },
  {
    type: 'tool_call',
    id: 'call_report',
    name: 'mcp__brobot__request_action',
    summary: JSON.stringify({ action: TEXT }),
  } as TranscriptEvent,
  {
    type: 'question_asked',
    requestId: 'req_report',
    piece: 'work_report',
    label: 'W3.4',
    prompt: TEXT,
    questions: [],
    action: { files: [{ resource: 'res_report', name: 'sample-report.pdf' }] },
  } as TranscriptEvent,
  { type: 'request_routed', requestId: 'req_report', to: 'a-person' } as TranscriptEvent,
  {
    type: 'tool_result',
    id: 'call_report',
    summary: 'The to-do is under Waiting on you.',
    ok: true,
  } as TranscriptEvent,
]
function supply(
  answerTodo: (
    session: string,
    request: string,
    done: boolean,
    note: string,
  ) => Promise<string | null>,
  open: (id: string) => void = () => {},
) {
  queue.supply(
    null,
    null,
    {
      held: new Set(),
      answerable: new Map(),
      answeredFromHere: new Set(),
      now: 1700000000000,
      lastLookAnswered: { questions: true, decisions: true },
    },
    {
      travel: () => {},
      settle: () => {},
      takeOver: () => {},
      open,
      answerTodo,
    },
  )
}
const settle = (): Promise<void> => settleTicks(nextTick, { timerMs: 0 })
afterEach(() => {
  unmountAll()
  queue.forget()
})

describe('to-dos in the conversation', () => {
  it('draws the real request as one card and shares pending and success with Waiting on you', async () => {
    const sent: unknown[] = []
    const opened: string[] = []
    let finish: (value: string | null) => void = () => {}
    supply(
      (...args) => {
        sent.push(args)
        return new Promise((resolve) => {
          finish = resolve
        })
      },
      (id) => opened.push(id),
    )
    const r = reactive(record(events))
    const m = mount(ConversationPane, paneProps({ record: r }), { width: 1200, height: 808 })
    expect(m.q('inline-todo-lead-req_report').textContent?.trim()).toBe(TEXT)
    expect(m.all('tool-entry')).toHaveLength(0)
    m.q('inline-todo-add-note-req_report').click()
    await nextTick()
    const note = m.q('inline-todo-note-req_report') as HTMLTextAreaElement
    expect(note.classList).toContain('note-box')
    note.value = 'The title matches.'
    note.dispatchEvent(new Event('input', { bubbles: true }))
    m.q('inline-todo-done-req_report').click()
    m.q('inline-todo-done-req_report').click()
    await nextTick()
    expect(sent).toEqual([['sess_1', 'req_report', true, 'The title matches.']])
    expect((m.q('inline-todo-done-req_report') as HTMLButtonElement).disabled).toBe(true)
    finish(null)
    await settle()
    expect(m.q('exchange-state').textContent).toContain('Done.')
    expect(m.all('inline-todo-done-req_report')).toHaveLength(0)
    const waiting = mount(WorkWaits, { part: 'todos' })
    expect(waiting.q('waiting-todo-said-req_report').textContent).toContain('Done.')
    waiting.q('waiting-todo-open-req_report').click()
    expect(opened).toEqual(['sess_1'])
  })
  it('sends Can’t do it with a note and keeps a refusal retryable', async () => {
    const sent: unknown[] = []
    supply(async (...args) => {
      sent.push(args)
      return 'The report request is still open. Try again.'
    })
    const m = mount(ConversationPane, paneProps({ record: record(events) }))
    m.q('inline-todo-add-note-req_report').click()
    await nextTick()
    const note = m.q('inline-todo-note-req_report') as HTMLTextAreaElement
    note.value = 'I cannot open the sample.'
    note.dispatchEvent(new Event('input', { bubbles: true }))
    m.q('inline-todo-cant-req_report').click()
    await settle()
    expect(sent).toEqual([['sess_1', 'req_report', false, 'I cannot open the sample.']])
    expect(m.q('inline-todo-said-req_report').textContent).toContain('still open')
    expect((m.q('inline-todo-cant-req_report') as HTMLButtonElement).disabled).toBe(false)
  })
  it('replayed answered and withdrawn requests have no answer controls', async () => {
    const withdrawn: TranscriptEvent = { type: 'question_withdrawn', requestId: 'req_report' }
    const answered: TranscriptEvent = {
      type: 'user_decision',
      requestId: 'req_report',
      outcome: 'answered',
      by: { who: 'a-person' },
    }
    const pieceEndings: TranscriptEvent[] = [
      { type: 'work_closed', piece: 'work_report', by: null },
      { type: 'work_taken_back', piece: 'work_report', by: null },
      {
        type: 'work_replied',
        piece: 'work_report',
        outcome: 'done',
        summary: 'Sample checked.',
        resources: [],
      },
      { type: 'question_ended_with_its_piece', requestId: 'req_report', ending: 'work-closed' },
    ]
    const replays: [TranscriptEvent[], string][] = [
      [[answered], 'An answer was sent.'],
      [[withdrawn], 'This to-do was withdrawn.'],
      ...pieceEndings.map((ending): [TranscriptEvent[], string] => [
        [ending],
        'This to-do has ended.',
      ]),
      ...pieceEndings.map((ending): [TranscriptEvent[], string] => [
        [withdrawn, ending],
        'This to-do was withdrawn.',
      ]),
    ]
    for (const [endings, said] of replays) {
      const m = mount(ConversationPane, paneProps({ record: record([...events, ...endings]) }))
      expect(m.q('exchange-preview').textContent?.trim()).toBe(TEXT)
      expect(m.q('exchange-state').textContent?.trim()).toBe(said)
      expect(m.all('inline-todo-done-req_report')).toHaveLength(0)
      expect(m.all('inline-todo-cant-req_report')).toHaveLength(0)
      m.unmount()
    }
  })
  it('an answered to-do opens to its whole words from its folded line', async () => {
    const rest = 'It is private, not published.\nOpen the sample, then read its last page.'
    const long = events.map((event) =>
      event.type === 'question_asked'
        ? ({ ...event, prompt: `${TEXT} ${rest}` } as TranscriptEvent)
        : event,
    )
    const answered: TranscriptEvent = {
      type: 'user_decision',
      requestId: 'req_report',
      outcome: 'answered',
      by: { who: 'a-person' },
    }
    const m = mount(ConversationPane, paneProps({ record: record([...long, answered]) }))
    expect(m.q('exchange-state').textContent?.trim()).toBe('An answer was sent.')
    expect(m.all('inline-todo-text-req_report')).toHaveLength(0)
    const toggle = m.q('exchange-toggle') as HTMLButtonElement
    toggle.focus()
    toggle.click()
    await nextTick()
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(toggle)
    expect(m.q('inline-todo-lead-req_report').textContent?.trim()).toBe(TEXT)
    const whole = m.q('inline-todo-text-req_report')
    expect(whole.textContent).toContain('read its last page.')
    expect(whole.classList.contains('folded')).toBe(false)
    expect(m.all('inline-todo-more-req_report')).toHaveLength(0)
    expect(m.all('inline-todo-done-req_report')).toHaveLength(0)
    toggle.click()
    await nextTick()
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(toggle)
    expect(whole.checkVisibility()).toBe(false)
  })
  it('updates the inline controls when the recorded request is answered elsewhere', async () => {
    const r = reactive(record(events))
    const m = mount(ConversationPane, paneProps({ record: r }))
    expect(m.all('inline-todo-done-req_report')).toHaveLength(1)
    applyEvent(r.transcript, {
      type: 'user_decision',
      requestId: 'req_report',
      outcome: 'answered',
    } as TranscriptEvent)
    await nextTick()
    expect(m.all('inline-todo-done-req_report')).toHaveLength(0)
    expect(m.q('exchange-state').textContent).not.toContain('Done.')
  })
  it.each(['work_closed', 'work_taken_back', 'work_replied'] as const)(
    'removes live answer controls when its piece receives %s',
    async (type) => {
      const r = reactive(record(events))
      const m = mount(ConversationPane, paneProps({ record: r }))
      expect(m.all('inline-todo-done-req_report')).toHaveLength(1)
      applyEvent(r.transcript, { type, piece: 'work_report' } as TranscriptEvent)
      await nextTick()
      expect(m.all('inline-todo-done-req_report')).toHaveLength(0)
      expect(m.all('inline-todo-cant-req_report')).toHaveLength(0)
      expect(m.all('inline-todo-note-req_report')).toHaveLength(0)
    },
  )
  it('a definitive host refusal closes the inline card and shows the recorded reason', async () => {
    const r = reactive(record(events))
    const m = mount(ConversationPane, paneProps({ record: r }))
    expect(m.all('inline-todo-done-req_report')).toHaveLength(1)
    markRequestFailed(r.transcript, 'req_report', 'This to-do was already answered.')
    await nextTick()
    expect(m.all('inline-todo-done-req_report')).toHaveLength(0)
    expect(m.q('exchange-state').textContent).toBe('This to-do was already answered.')
  })
  it('renaming the work leaves its to-do actionable', async () => {
    const m = mount(
      ConversationPane,
      paneProps({
        record: record([
          ...events,
          {
            type: 'work_retitled',
            piece: 'work_report',
            title: 'Renamed sample',
          } as TranscriptEvent,
        ]),
      }),
    )
    expect(m.all('inline-todo-done-req_report')).toHaveLength(1)
  })
})
