import { afterEach, expect, it } from 'vitest'
import { nextTick } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { createTranscript } from '../../src/renderer/src/lib/transcript'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { mount, paneProps, record, unmountAll } from './harness'

/**
 * The side panel's Running now rows come from the conversation as it is now. A person who has
 * scrolled back through older history reads an older page, and a press on a row still opens what
 * is running now.
 */

afterEach(unmountAll)

function runningCommand() {
  return record([
    { type: 'status', state: 'working' } as unknown as TranscriptEvent,
    {
      type: 'tool_call',
      id: 'exec-river-count',
      name: 'shell',
      summary: 'count the river stones',
      run: { kind: 'command', input: 'count the river stones' },
    } as unknown as TranscriptEvent,
  ])
}

async function openFromRunningNow(session: ReturnType<typeof record>) {
  const m = mount(ConversationPane, paneProps({ record: session, drawerOpen: true }), {
    width: 1400,
    height: 900,
  })
  await nextTick()
  const row = m.q('running-now-rows').querySelector<HTMLElement>('[data-cy=panel-row]')
  expect(row, 'the running command is not listed in Running now').not.toBeNull()
  row!.click()
  await nextTick()
  await nextTick()
  await nextTick()
  expect(m.host.textContent).not.toContain('Output not available')
  expect(m.q('tool-input').textContent).toContain('count the river stones')
}

it('opens a running command from Running now at the newest page', async () => {
  await openFromRunningNow(runningCommand())
})

it('opens a running command from Running now while the transcript shows older history', async () => {
  const session = runningCommand()
  // Paged back: the reading copy is an older page without the command; the live copy keeps it.
  session.transcript = createTranscript()
  await openFromRunningNow(session)
})

it('says a background run has no output yet while the transcript shows older history', async () => {
  const session = record([
    {
      type: 'background_work',
      source: 'fixture',
      running: [
        {
          id: 'route-task',
          description: 'Route notes',
          run: { kind: 'command', input: 'Read the route notes.' },
        },
      ],
    } as unknown as TranscriptEvent,
  ])
  session.transcript = createTranscript()
  const m = mount(ConversationPane, paneProps({ record: session, drawerOpen: true }), {
    width: 1400,
    height: 900,
  })
  await nextTick()
  m.q('panel-row').click()
  await nextTick()
  await nextTick()
  await nextTick()
  const sheet = m.q('close-overlay').closest('.sheet-shell')!
  expect(sheet.querySelector('[data-cy=run-input]')?.textContent).toContain('Read the route notes.')
  expect(sheet.querySelector('[data-cy=run-no-output]')?.textContent).toBe('No output yet.')
})
