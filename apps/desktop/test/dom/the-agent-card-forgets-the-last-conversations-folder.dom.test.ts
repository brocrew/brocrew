import { afterEach, expect, it } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import SessionDrawer from '../../src/renderer/src/components/SessionDrawer.vue'
import type { CreatedSession, RevealResult } from '../../src/shared/runtime-ipc'
import { drawerProps, META, mount, unmountAll } from './harness'

afterEach(unmountAll)

it('a folder message about one conversation is not shown on the next one', async () => {
  const session = ref<CreatedSession>(META)
  const view = mount(
    defineComponent({
      setup() {
        return () =>
          h(SessionDrawer as never, {
            ...drawerProps({
              tab: 'open',
              session: session.value,
              onRevealPath: async (): Promise<RevealResult> => ({ ok: false, reason: 'gone' }),
            }),
          })
      },
    }),
    {},
    { width: 380, height: 900 },
  )

  view.host.querySelector<HTMLButtonElement>('[data-cy="card-workspace-open"]')!.click()
  await nextTick()
  await nextTick()
  expect(view.host.textContent).toContain('That folder is no longer there.')

  // The person selects another conversation; the drawer is reused in place.
  session.value = { ...META, sessionId: 'sess_2', cwd: '/work/other' }
  await nextTick()
  await nextTick()

  expect(view.host.querySelector('[data-cy="card-workspace-open"]')).not.toBeNull()
  expect(view.host.textContent).not.toContain('That folder is no longer there.')
})
