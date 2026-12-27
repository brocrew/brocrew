import { foldStorage } from './fold-storage-fixture'
import { describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import type { RuntimeEvent } from '@brobot2/runtime'
import SessionDrawer from '../../src/renderer/src/components/SessionDrawer.vue'
import { applyEvent, createTranscript } from '../../src/renderer/src/lib/transcript'
import { META, drawerProps, mount, unmountAll, visible, type Mounted } from './harness'
import { aDocument, withDocuments } from './person-documents.fixture'

/**
 * The Agent panel's four folds: Current task, Files here, the still-running block and the scheduled-jobs
 * block. Each keeps the state a person left it in when the panel shows another conversation, and
 * when the panel is drawn again. The still-running block's own fold is checked here too.
 */

const storage = foldStorage()

const OTHER = 'sess_another_conversation'

const documentOf = (conversation: string) =>
  aDocument({ id: `doc_${conversation}`, conversations: [conversation] })

/** A conversation with one thing still running and one job scheduled. */
function busy(id: string) {
  const state = createTranscript()
  applyEvent(state, {
    type: 'background_work',
    running: [{ id: `bg_${id}`, kind: 'local_bash', description: 'the long build' }],
    source: 'background_tasks_changed',
  } as RuntimeEvent)
  applyEvent(state, {
    type: 'scheduled_work',
    jobs: [{ id: `job_${id}`, schedule: '17 12 7 10 *', recurring: false, prompt: 'check it' }],
    source: 'hook/Stop',
  } as RuntimeEvent)
  return state
}

/** The panel on one conversation, with a way to show it another. */
function panel(tab: 'open' | 'changes'): {
  m: Mounted
  show: (conversation: string) => Promise<void>
} {
  const shown = ref(META.sessionId)
  const { Host } = withDocuments(
    SessionDrawer,
    () =>
      drawerProps({
        tab,
        session: { ...META, sessionId: shown.value },
        state: busy(shown.value),
        fromPane: { canOpenDocument: true, canStopBackgroundWork: true },
      }),
    async () => [documentOf(META.sessionId), documentOf(OTHER)],
  )
  const m = mount(Host, {}, { width: 560, height: 1200 })
  return {
    m,
    show: async (conversation) => {
      shown.value = conversation
      await nextTick()
      await nextTick()
    },
  }
}

/** Each fold: its heading button, and something it hides. */
const FOLDS = [
  {
    name: 'Current task',
    button: (m: Mounted) => m.q('card-task').querySelector<HTMLElement>('.head > button')!,
    key: 'brobot2.cardTaskFolded',
  },
  {
    name: 'Files here',
    button: (m: Mounted) => m.q('card-files').querySelector<HTMLElement>('.head > button')!,
    key: 'brobot2.cardFilesFolded',
  },
] as const

describe('a fold stays as it was left, in every conversation', () => {
  for (const [index, fold] of FOLDS.entries()) {
    const tab = index === 0 ? 'open' : 'changes'
    it(fold.name + ' keeps its own fold on switch and remount', async () => {
      const { m, show } = panel(tab)
      await vi.waitFor(() => fold.button(m))
      expect(fold.button(m).getAttribute('aria-expanded')).toBe('true')
      fold.button(m).click()
      await nextTick()
      expect(storage().getItem(fold.key)).toBe('true')
      expect(storage().getItem(FOLDS[1 - index]!.key)).toBeNull()
      await show(OTHER)
      expect(fold.button(m).getAttribute('aria-expanded')).toBe('false')
      if (tab === 'open') {
        expect(visible(m.q(`panel-run-background:bg_${OTHER}`))).toBe(true)
        expect(visible(m.q(`schedule-open-job_${OTHER}`))).toBe(true)
      }
      unmountAll()
      const again = panel(tab)
      await vi.waitFor(() => fold.button(again.m))
      expect(fold.button(again.m).getAttribute('aria-expanded')).toBe('false')
    })
  }
  it('⚑ one key for each fold, shared by every conversation', () => {
    expect(new Set(FOLDS.map((fold) => fold.key)).size).toBe(FOLDS.length)
    for (const fold of FOLDS) expect(fold.key).not.toContain('sess_')
  })
})
