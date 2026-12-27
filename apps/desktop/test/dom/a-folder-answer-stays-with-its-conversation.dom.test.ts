import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import SessionDrawer from '../../src/renderer/src/components/SessionDrawer.vue'
import type { CreatedSession, RevealResult } from '../../src/shared/runtime-ipc'
import { drawerProps, META, mount, unmountAll } from './harness'

/**
 * Open folder asks the main process about the conversation on screen. When the answer comes back
 * after the person has gone to another conversation, it is about the one they left, so it is not
 * shown under the new one.
 */

const copy = vi.hoisted(() => vi.fn<(text: string) => Promise<boolean>>())
vi.mock('../../src/renderer/src/lib/copy-text', () => ({ copyText: copy }))
afterEach(unmountAll)

/** The drawer on `tab`, whose folder presses wait until the test answers them, in press order. */
function drawer(tab: 'open' | 'info') {
  const answers: ((result: RevealResult) => void)[] = []
  const session = ref<CreatedSession>(META)
  const view = mount(
    defineComponent({
      setup() {
        return () =>
          h(SessionDrawer as never, {
            ...drawerProps({
              tab,
              session: session.value,
              onRevealPath: () => new Promise<RevealResult>((done) => answers.push(done)),
            }),
          })
      },
    }),
    {},
    { width: 380, height: 900 },
  )
  const show = async (next: CreatedSession) => {
    session.value = next
    await nextTick()
  }
  return { view, answers, show }
}

const OTHER: CreatedSession = { ...META, sessionId: 'sess_2', cwd: '/work/other' }

async function answerAfterSwitch(tab: 'open' | 'info', press: string, said: string) {
  const { view, answers, show } = drawer(tab)
  view.q(press).click()
  await nextTick()
  await show(OTHER)
  answers[0]!({ ok: false, reason: 'gone' })
  await nextTick()
  await nextTick()
  expect(
    view.host.querySelector(`[data-cy="${press}"]`),
    'the new conversation has no such row',
  ).not.toBeNull()
  expect(view.host.textContent).not.toContain(said)
}

it("the Info sheet's folder answer about the last conversation is not shown on the next", async () => {
  await answerAfterSwitch('info', 'info-reveal-cwd', 'nothing there any more')
})

async function lateFailureAfterNewerPress(tab: 'open' | 'info', press: string, said: string) {
  const { view, answers, show } = drawer(tab)
  view.q(press).click()
  await nextTick()
  await show(OTHER)
  await show(META)
  view.q(press).click()
  await nextTick()
  answers[1]!({ ok: true, path: '/work/project' })
  await nextTick()
  answers[0]!({ ok: false, reason: 'gone' })
  await nextTick()
  await nextTick()
  expect(answers, 'the second press was not sent').toHaveLength(2)
  expect(view.host.textContent).not.toContain(said)
}

it("the Info sheet's newer folder answer wins over an older one that comes back later", async () => {
  await lateFailureAfterNewerPress('info', 'info-reveal-cwd', 'nothing there any more')
})

it('keeps a pending copy result with the folder that was copied', async () => {
  const { view, show } = drawer('info')
  let finish!: (ok: boolean) => void
  copy.mockReturnValueOnce(
    new Promise<boolean>((resolve) => {
      finish = resolve
    }),
  )
  view.q('info-copy-cwd').click()
  expect(copy).toHaveBeenCalledWith(META.cwd)
  await show(OTHER)
  finish(true)
  await nextTick()
  await nextTick()
  expect(view.q('info-copy-cwd').title).toBe('Copy the working folder path')
  copy.mockResolvedValueOnce(true)
  view.q('info-copy-cwd').click()
  await vi.waitFor(() => expect(view.q('info-copy-cwd').title).toBe('Copied'))
})
it('leaves model and reasoning in Agent', async () => {
  const { show, view } = drawer('info')
  await show({
    ...META,
    liveness: {
      ...META.liveness,
      agent: [
        { label: 'model', value: 'demo-model' },
        { label: 'reasoning', value: 'demo-effort' },
      ],
    },
  })
  expect(view.q('session-cwd').textContent).toContain(META.cwd)
  expect(view.host.textContent).not.toContain('demo-model')
  expect(view.host.textContent).not.toContain('demo-effort')
})
