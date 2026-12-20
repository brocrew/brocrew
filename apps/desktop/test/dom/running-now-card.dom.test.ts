import { mapWorkflowEvents, startMapReader } from '../panel-run.fixture'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive, ref } from 'vue'
import RunningNowCard from '../../src/renderer/src/components/RunningNowCard.vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { applyEvent, createTranscript } from '../../src/renderer/src/lib/transcript'
import { memoryStorage } from './memory-storage'
import { mount, paneProps, record, unmountAll, visible } from './harness'

let storage: Storage
beforeEach(() => {
  storage = memoryStorage()
  vi.stubGlobal('localStorage', storage)
})
afterEach(() => {
  unmountAll()
  vi.unstubAllGlobals()
})
const tick = async (): Promise<void> => {
  await nextTick()
  await nextTick()
  await nextTick()
}

it('keeps the empty card and history door visible', () => {
  const m = mount(RunningNowCard, { state: createTranscript() }, { width: 380 })
  expect(m.q('running-now-title').textContent).toBe('Jobs')
  expect(m.q('panel-agents').textContent).toContain('Nothing running.')
  expect(m.q('past-runs-open').textContent).toContain('(0)')
})

it('deduplicates a native child and background identity and counts a wake-up with what is running', async () => {
  const state = reactive(createTranscript())
  startMapReader(state)
  state.background.running = [
    { id: 'map-reader', description: 'Read the map' },
    { id: 'command', description: 'Check paths', kind: 'shell' },
  ]
  state.schedule.jobs = [
    { id: 'wake', schedule: '* * * * *', prompt: 'Check the map', listedSince: 1 },
  ]
  const m = mount(RunningNowCard, { state }, { width: 380 })
  expect(m.q('running-now-rows').querySelectorAll('[data-cy="panel-row"]')).toHaveLength(2)
  expect(m.q('panel-agents').querySelector('.count')?.textContent).toBe('(3)')
  expect(m.q('schedule-open-wake').textContent).toContain('Check the map')
  // Inside the card the jobs have no heading or frame of their own.
  const bar = m.q('schedule-bar')
  expect(bar.classList.contains('embedded')).toBe(true)
  expect(bar.querySelector('.sch-head')).toBeNull()
  expect(getComputedStyle(bar).borderTopWidth).toBe('0px')
  for (const event of mapWorkflowEvents()) applyEvent(state, event)
  state.workflows['map-review']!.description = 'A short detail'
  await tick()
  const row = m.host.querySelector<HTMLElement>('[data-run-key="workflow:map-review"]')!
  const height = row.getBoundingClientRect().height
  state.workflows['map-review']!.description =
    '**Bold detail**  \nsecond line\n\n- first item\n- next item'
  await tick()
  const detail = row.querySelector<HTMLElement>('.detail')!
  expect(detail.querySelector('.markdown-words')?.classList.contains('compact')).toBe(true)
  expect(detail.querySelector('strong')?.textContent).toBe('Bold detail')
  expect(getComputedStyle(detail).display).not.toBe('none')
  expect(row.getBoundingClientRect().height).toBeLessThanOrEqual(height + 1)
  for (const br of detail.querySelectorAll('br')) expect(getComputedStyle(br).display).toBe('none')
})

it('moves an ended child to searchable past runs without another read', async () => {
  const state = reactive(createTranscript())
  applyEvent(state, {
    type: 'sub_agent',
    agentId: 'map-reader',
    phase: 'started',
    title: 'Read the map',
  })
  const m = mount(RunningNowCard, { state }, { width: 760 })
  expect(m.q('running-now-rows').textContent).toContain('Read the map')
  applyEvent(state, {
    type: 'sub_agent',
    agentId: 'map-reader',
    phase: 'ended',
    outcome: 'completed',
  })
  await tick()
  expect(m.q('running-now-rows').textContent).toContain('Nothing running.')
  expect(m.q('past-runs-open').textContent).toContain('(1)')
  m.q('past-runs-open').click()
  await tick()
  expect(m.q('past-runs-count').textContent).toContain('1 run')
  expect(m.q('past-runs-rows').querySelectorAll('[data-cy="panel-row"]')).toHaveLength(1)
  expect(m.q('past-runs-rows').textContent).toContain('Read the map')
  expect(m.q('past-runs-rows').textContent).toContain('Done')
  const query = m.q('past-runs-search') as HTMLInputElement
  query.value = 'absent'
  query.dispatchEvent(new Event('input'))
  await tick()
  expect(m.q('past-runs-dialog').textContent).toContain('No past runs match this view.')
})

it('offers the short missing-output message without fabricating output', async () => {
  const state = createTranscript()
  state.background.running = [{ id: 'command', description: 'Check paths' }]
  const m = mount(RunningNowCard, { state }, { width: 760 })
  m.q('panel-row').click()
  await tick()
  expect(m.host.textContent).toContain('Output not available')
})

it('opens the native transcript through the existing pane reader', async () => {
  const asked: unknown[] = []
  const r = record([
    { type: 'user_turn', text: 'Read the map' },
    { type: 'sub_agent', agentId: 'map-reader', phase: 'started', title: 'Read the map' },
  ])
  const m = mount(
    ConversationPane,
    paneProps({
      record: r,
      drawerOpen: true,
      onReadChildWork: async (what: unknown) => {
        asked.push(what)
        return {
          ok: true,
          part: 'transcript',
          name: 'map-reader.jsonl',
          runId: null,
          taskId: null,
          text: '',
          truncated: false,
          bytes: 0,
          entries: [{ type: 'assistant_message', text: 'Three paths found.' }],
        }
      },
    }),
    { width: 1400, height: 900 },
  )
  expect(asked).toEqual([])
  m.q('panel-agents').querySelector<HTMLButtonElement>('[data-cy="panel-row"]')!.click()
  await tick()
  expect(asked.length).toBeGreaterThan(0)
  expect(
    asked.every(
      (what) =>
        JSON.stringify(what) === JSON.stringify({ part: 'transcript', agentId: 'map-reader' }),
    ),
  ).toBe(true)
  expect(m.q('child-work-viewer').textContent).toContain('Three paths found.')
})

it('opens the selected workflow component and reads its artifact only through the output action', async () => {
  const asked: string[] = []
  const m = mount(
    ConversationPane,
    paneProps({
      drawerOpen: true,
      record: record([
        ...mapWorkflowEvents(),
        {
          type: 'workflow_run',
          taskId: 'map-review',
          toolUseId: 'workflow-call',
          name: 'Review the map',
          outcome: 'completed',
          outputFile: '/sample/map-review.output',
          source: 'task_notification',
        },
      ]),
      onReadWorkflowOutput: async (id: string) => {
        asked.push(id)
        return {
          ok: true,
          name: 'map-review.output',
          text: 'Three paths checked.',
          truncated: false,
          bytes: 20,
        }
      },
    }),
    { width: 1400, height: 900 },
  )
  expect(asked).toEqual([])
  m.q('past-runs-open').click()
  await tick()
  m.q('panel-run-workflow:map-review')
    .querySelector<HTMLButtonElement>('[data-cy="panel-row"]')!
    .click()
  await tick()
  expect(asked).toEqual([])
  expect(m.all('workflow-entry')).toHaveLength(2)
  expect(m.all('workflow-output-viewer')).toHaveLength(0)
  m.q('workflow-open-output').click()
  await tick()
  expect(asked).toEqual(['map-review'])
  expect(m.q('workflow-output-viewer').textContent).toContain('Three paths checked.')
})

const fold = (m: ReturnType<typeof mount>): HTMLButtonElement =>
  m.q('panel-agents').querySelector<HTMLButtonElement>('.head > button')!
const startCheck = (state: ReturnType<typeof createTranscript>): void => {
  state.background.running = [{ id: 'check', description: 'Check paths', kind: 'shell' }]
}

it('is closed at zero jobs and opens when the person opens it', async () => {
  const m = mount(RunningNowCard, { state: createTranscript() }, { width: 380 })
  expect(fold(m).getAttribute('aria-expanded')).toBe('false')
  expect(m.q('panel-agents').querySelector('.count')?.textContent).toBe('(0)')
  expect(visible(m.q('running-now-rows'))).toBe(false)
  fold(m).click()
  await tick()
  expect(fold(m).getAttribute('aria-expanded')).toBe('true')
  expect(visible(m.q('running-now-rows'))).toBe(true)
  expect(m.q('running-now-rows').textContent).toContain('Nothing running.')
})

it('holds what the person chose while jobs run, and closes when Jobs next empties', async () => {
  const state = reactive(createTranscript())
  const m = mount(RunningNowCard, { state }, { width: 380 })
  fold(m).click()
  await tick()
  startCheck(state)
  await tick()
  expect(fold(m).getAttribute('aria-expanded')).toBe('true')
  state.background.running = []
  await tick()
  expect(fold(m).getAttribute('aria-expanded')).toBe('false')
})

it('applies the automatic rule again after Jobs has emptied, whatever the person did before', async () => {
  const state = reactive(createTranscript())
  const m = mount(RunningNowCard, { state }, { width: 380 })
  startCheck(state)
  await tick()
  fold(m).click()
  await tick()
  expect(fold(m).getAttribute('aria-expanded')).toBe('false')
  state.background.running = []
  await tick()
  startCheck(state)
  await tick()
  expect(fold(m).getAttribute('aria-expanded')).toBe('true')
  state.background.running = []
  await tick()
  expect(fold(m).getAttribute('aria-expanded')).toBe('false')
})

it('lets a choice saved by an earlier build end where Jobs holds nothing', async () => {
  storage.setItem('brobot2.cardRunningNowChoice', 'false')
  const state = reactive(createTranscript())
  const m = mount(RunningNowCard, { state }, { width: 380 })
  expect(fold(m).getAttribute('aria-expanded')).toBe('false')
  expect(storage.getItem('brobot2.cardRunningNowChoice')).not.toBe('false')
  startCheck(state)
  await tick()
  expect(fold(m).getAttribute('aria-expanded')).toBe('true')
})

it('ends a choice whose jobs ended while the card was not drawn', async () => {
  const state = reactive(createTranscript())
  startCheck(state)
  const first = mount(RunningNowCard, { state }, { width: 380 })
  fold(first).click()
  await tick()
  fold(first).click()
  await tick()
  expect(storage.getItem('brobot2.cardRunningNowChoice')).toBe('false')
  first.unmount()
  state.background.running = []
  const again = mount(RunningNowCard, { state }, { width: 380 })
  expect(fold(again).getAttribute('aria-expanded')).toBe('false')
  startCheck(state)
  await tick()
  expect(fold(again).getAttribute('aria-expanded')).toBe('true')
})

it('ends a press when the panel is shown for a conversation with nothing running', async () => {
  const busy = reactive(createTranscript())
  startCheck(busy)
  const idle = reactive(createTranscript())
  const shown = ref<'busy' | 'idle'>('busy')
  const m = mount(
    defineComponent({
      render: () =>
        h(RunningNowCard, {
          state: shown.value === 'busy' ? busy : idle,
          conversation: shown.value,
        }),
    }),
    {},
    { width: 380 },
  )
  fold(m).click()
  await tick()
  expect(fold(m).getAttribute('aria-expanded')).toBe('false')
  shown.value = 'idle'
  await tick()
  expect(fold(m).getAttribute('aria-expanded')).toBe('false')
  shown.value = 'busy'
  await tick()
  expect(fold(m).getAttribute('aria-expanded')).toBe('true')
})

it('keeps a choice while the jobs of the conversation shown have not been read yet', async () => {
  const busy = reactive(createTranscript())
  startCheck(busy)
  const later = reactive(createTranscript())
  const shown = ref<'busy' | 'later'>('busy')
  const laterRead = ref(false)
  const m = mount(
    defineComponent({
      render: () =>
        h(RunningNowCard, {
          state: shown.value === 'busy' ? busy : later,
          conversation: shown.value,
          read: shown.value === 'busy' || laterRead.value,
        }),
    }),
    {},
    { width: 380 },
  )
  fold(m).click()
  await tick()
  expect(fold(m).getAttribute('aria-expanded')).toBe('false')
  expect(storage.getItem('brobot2.cardRunningNowChoice')).toBe('true')
  // Its jobs have not arrived: that is not Jobs emptying, and the person's choice stands.
  shown.value = 'later'
  await tick()
  expect(storage.getItem('brobot2.cardRunningNowChoice')).toBe('true')
  startCheck(later)
  laterRead.value = true
  await tick()
  expect(fold(m).getAttribute('aria-expanded')).toBe('false')
  // Once read, a real zero still ends the choice.
  later.background.running = []
  await tick()
  expect(storage.getItem('brobot2.cardRunningNowChoice')).not.toBe('true')
})

it('keeps a choice across a conversation that is still opening in the pane', async () => {
  storage.setItem('brobot2.cardRunningNowChoice', 'true')
  const r = reactive(record([]))
  r.phase = 'opening'
  const m = mount(ConversationPane, paneProps({ record: r, drawerOpen: true }), {
    width: 1400,
    height: 900,
  })
  expect(storage.getItem('brobot2.cardRunningNowChoice')).toBe('true')
  startCheck(r.transcript)
  r.phase = 'open'
  await tick()
  expect(fold(m).getAttribute('aria-expanded')).toBe('false')
  expect(storage.getItem('brobot2.cardRunningNowChoice')).toBe('true')
})

it('opens by itself when a job starts and closes again when none is left', async () => {
  const state = reactive(createTranscript())
  const m = mount(RunningNowCard, { state }, { width: 380 })
  expect(fold(m).getAttribute('aria-expanded')).toBe('false')
  startCheck(state)
  await tick()
  expect(fold(m).getAttribute('aria-expanded')).toBe('true')
  expect(visible(m.q('running-now-rows'))).toBe(true)
  state.background.running = []
  await tick()
  expect(fold(m).getAttribute('aria-expanded')).toBe('false')
})

it('remembers what the person chose while jobs run, and closes at zero only while they have not chosen', async () => {
  const running = reactive(createTranscript())
  startCheck(running)
  const first = mount(RunningNowCard, { state: running }, { width: 380 })
  expect(storage.getItem('brobot2.cardRunningNowChoice')).toBeNull()
  fold(first).click()
  await tick()
  expect(storage.getItem('brobot2.cardRunningNowChoice')).toBe('true')
  first.unmount()

  const shut = mount(RunningNowCard, { state: running }, { width: 380 })
  expect(fold(shut).getAttribute('aria-expanded')).toBe('false')
  fold(shut).click()
  await tick()
  expect(storage.getItem('brobot2.cardRunningNowChoice')).toBe('false')
  shut.unmount()

  const opened = mount(RunningNowCard, { state: running }, { width: 380 })
  expect(fold(opened).getAttribute('aria-expanded')).toBe('true')
})

it('counts a fold saved before this rule as no choice, and keeps the next press as a choice', async () => {
  storage.setItem('brobot2.cardRunningNowFolded', 'true')
  const running = reactive(createTranscript())
  startCheck(running)
  const first = mount(RunningNowCard, { state: running }, { width: 380 })
  expect(fold(first).getAttribute('aria-expanded')).toBe('true')
  first.unmount()
  storage.setItem('brobot2.cardRunningNowFolded', 'false')
  const state = reactive(createTranscript())
  const again = mount(RunningNowCard, { state }, { width: 380 })
  expect(fold(again).getAttribute('aria-expanded')).toBe('false')
  startCheck(state)
  await tick()
  expect(fold(again).getAttribute('aria-expanded')).toBe('true')
  fold(again).click()
  await tick()
  expect(storage.getItem('brobot2.cardRunningNowChoice')).toBe('true')
  expect(storage.getItem('brobot2.cardRunningNowFolded')).toBe('false')
  again.unmount()
  const kept = mount(RunningNowCard, { state }, { width: 380 })
  expect(fold(kept).getAttribute('aria-expanded')).toBe('false')
})
