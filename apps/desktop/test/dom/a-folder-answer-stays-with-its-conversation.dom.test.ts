import { afterEach, expect, it } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import SessionDrawer from '../../src/renderer/src/components/SessionDrawer.vue'
import type { CreatedSession, RevealResult } from '../../src/shared/runtime-ipc'
import { drawerProps, META, mount, unmountAll } from './harness'

/**
 * Open folder asks the main process about the conversation on screen. When the answer comes back
 * after the person has gone to another conversation, it is about the one they left, so it is not
 * shown under the new one.
 */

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

it("the card's Open folder answer about the last conversation is not shown on the next", async () => {
  await answerAfterSwitch('open', 'card-workspace-open', 'That folder is no longer there.')
})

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

it("the card's newer Open folder answer wins over an older one that comes back later", async () => {
  await lateFailureAfterNewerPress('open', 'card-workspace-open', 'That folder is no longer there.')
})

it("the Info sheet's newer folder answer wins over an older one that comes back later", async () => {
  await lateFailureAfterNewerPress('info', 'info-reveal-cwd', 'nothing there any more')
})
