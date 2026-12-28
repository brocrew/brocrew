import { afterEach, expect, it } from 'vitest'
import { nextTick } from 'vue'
import AttentionQueue from '../../src/renderer/src/components/AttentionQueue.vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { railFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { openStepSays } from '../../src/renderer/src/lib/open-steps'
import { panelRuns } from '../../src/renderer/src/lib/panel-runs'
import type { TranscriptEvent } from '../../src/shared/runtime-ipc'
import {
  META,
  mount,
  paneProps,
  permission,
  permissionOnQueue,
  record,
  unmountAll,
} from './harness'

afterEach(() => {
  unmountAll()
  railFacts().clear()
})

const CALL = {
  type: 'tool_call',
  id: 'call_1',
  name: 'Bash',
  summary: 'sleep 100',
  run: { kind: 'command', input: 'sleep 100' },
} as TranscriptEvent
const RUNNING = { type: 'activity', phase: 'tool', detail: 'Bash' } as TranscriptEvent

function pane(events: TranscriptEvent[], state: 'live' | 'disconnected') {
  const r = record(events)
  r.meta = { ...META, liveness: { ...META.liveness, state, since: 0 } }
  const view = mount(ConversationPane, paneProps({ record: r }), { width: 1200 })
  const step = () => view.host.querySelector('[data-cy="tool-open"]')?.textContent?.trim()
  const pill = () => view.all('activity-pill').map((one) => one.textContent?.trim())
  const jobs = () =>
    panelRuns(r.transcript, openStepSays(r.transcript.items, state === 'disconnected')).active.map(
      (one) => one.status,
    )
  return { view, step, pill, jobs }
}

it('says "running" of a step while its server is there, and not while it is away', () => {
  const events = [{ type: 'status', state: 'working' } as TranscriptEvent, CALL, RUNNING]

  const there = pane(events, 'live')
  expect(there.step()).toBe('running…')
  expect(there.pill().join()).toContain('running Bash')
  expect(there.view.all('transcript-working')).toHaveLength(1)
  expect(there.jobs()).toEqual(['Running'])
  unmountAll()

  const away = pane(events, 'disconnected')
  expect(away.step()).toBe('Server unavailable.')
  expect(away.pill()).toEqual([])
  expect(away.view.all('transcript-working')).toHaveLength(0)
  expect(away.view.q('prompt-input').getAttribute('placeholder')).not.toContain('working')
  expect(away.jobs()).toEqual(['Server unavailable.'])
})

it.each([
  ['a call known by the request’s own id', permission('call_1')],
  ['a call the request names', { ...permission('number:7'), toolCallId: 'call_1' }],
])('says "waiting for you" of %s until it is answered', (_, asked) => {
  const waiting = pane(
    [
      { type: 'status', state: 'working' } as TranscriptEvent,
      CALL,
      RUNNING,
      { type: 'status', state: 'waiting_permission' } as TranscriptEvent,
      asked,
    ],
    'live',
  )
  expect(waiting.step()).toBe('waiting for you')
  expect(waiting.pill().join()).toContain('waiting for you')
  expect(waiting.pill().join()).not.toContain('running')
  expect(waiting.jobs()).toEqual(['Waiting for you'])
})

it('names the server on a request’s card, and nothing for this computer', async () => {
  const request = permissionOnQueue('sess_1', permission('call_1'))
  const view = mount(AttentionQueue, { requests: [request], now: 0 }, { width: 900 })
  const head = () => view.host.querySelector('.request-head')!.textContent
  expect(head()).not.toContain('Build box')

  railFacts().update({
    listedConversations: [{ sessionId: 'sess_1', server: 'Build box' } as never],
  })
  await nextTick()
  expect(head()).toContain('Build box')
})
