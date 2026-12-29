import type { TranscriptEvent } from '../../src/shared/conversation-events'
import type { WorkReport } from '../../src/shared/task-contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick, reactive } from 'vue'
import AgentCard from '../../src/renderer/src/components/AgentCard.vue'
import { facetsOfState } from '../../src/renderer/src/lib/agent-state'
import { sessionPanel } from '../../src/renderer/src/lib/session-panel'
import { applyEvent, createTranscript } from '../../src/renderer/src/lib/transcript'
import { settleTicks } from '../helpers/test-timing'
import { mount, unmountAll, type Mounted } from './harness'

/**
 * The latest-answer popup draws the references in an answer as the conversation's transcript
 * does: the same component, handed the same context. A path main found and a file this
 * conversation was handed are controls there, and a press does what it does in the transcript.
 */

const DOCUMENT = 'res_4d2c3b1a5e6f4a7b8c9d0e1f2a3b4c5d'
const PATH = '/Users/fictional/work/notes.md'

const report: WorkReport = {
  piece: 'work_1',
  label: 'W1.4',
  owner: 'sess_worker',
  state: 'answered',
  outcome: 'done',
  resources: [DOCUMENT],
}

const events: TranscriptEvent[] = [
  {
    type: 'user_turn',
    attribution: 'app_authored',
    text: `W1.4 (work_1) was answered by sess_worker: done.\n\nIts resources: ${DOCUMENT} (answer.md). Read one with read_document.`,
    work: report,
  } as TranscriptEvent,
  { type: 'user_turn', text: 'What did the worker write?', humanInitiated: true },
  {
    type: 'assistant_message',
    text: `It wrote ${DOCUMENT} and kept notes in ${PATH} for you.`,
    phase: 'final',
  },
  { type: 'turn', state: 'completed' },
]

function installMain(): { opens: { sessionId: string; text: string }[] } {
  const main = { opens: [] as { sessionId: string; text: string }[] }
  ;(window as unknown as { api?: unknown }).api = {
    runtime: {
      resolveMessagePaths: async (ask: { texts: string[] }) =>
        ask.texts.map((text) =>
          text === PATH
            ? { text, found: true, absolute: text, name: 'notes.md', kind: 'file', opens: true }
            : { text, found: false },
        ),
      openMessagePath: async (target: { sessionId: string; text: string }) => {
        main.opens.push(target)
        return { ok: true, did: 'opened' }
      },
      revealMessagePath: async () => ({ ok: true, path: PATH }),
    },
  }
  return main
}

afterEach(() => {
  unmountAll()
  delete (window as unknown as { api?: unknown }).api
})

const settle = (): Promise<void> => settleTicks(nextTick, { rounds: 6, microtask: true })

async function popup(opened: string[]): Promise<Mounted> {
  const state = reactive(createTranscript())
  events.forEach((event, ordinal) => applyEvent(state, event, 1000 + ordinal, ordinal))
  const view = mount(
    AgentCard,
    {
      state,
      fromPane: { shown: state, canOpenDocument: true },
      panel: sessionPanel(state),
      canOpen: true,
      facets: facetsOfState({ is: 'idle' }),
      conversation: 'sess_1',
      who: 'Fictional agent',
      onOpenDocument: (resourceId: string) => opened.push(resourceId),
    },
    { width: 360, height: 900 },
  )
  await settle()
  view.q('card-human-answer').click()
  await settle()
  return view
}

describe('the latest-answer popup draws references as the transcript does', () => {
  it('a path main found is a control that opens it for this conversation', async () => {
    const main = installMain()
    const view = await popup([])
    const final = view.q('human-answer-final')
    const control = final.querySelector<HTMLButtonElement>('[data-cy="message-path"]')
    expect(control, 'the path in the popup is drawn as plain text').not.toBeNull()
    expect(control!.dataset.messagePath).toBe(PATH)
    control!.click()
    await settle()
    expect(main.opens).toEqual([{ sessionId: 'sess_1', text: PATH }])
  })

  it('a file this conversation was handed is a press that opens that document', async () => {
    installMain()
    const opened: string[] = []
    const view = await popup(opened)
    const press = view
      .q('human-answer-final')
      .querySelector<HTMLElement>('[data-cy="open-the-document"]')
    expect(press, 'the id in the popup is drawn as plain text').not.toBeNull()
    expect(press!.getAttribute('data-document')).toBe(DOCUMENT)
    press!.click()
    await settle()
    expect(opened).toEqual([DOCUMENT])
  })
})
