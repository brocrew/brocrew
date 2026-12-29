import { afterEach, beforeEach, expect, it } from 'vitest'
import { useWhoCalledWhom } from '../../src/renderer/src/composables/useWhoCalledWhom'
import type { RuntimeBridge } from '../../src/shared/runtime-ipc'
import { openAgentPanel } from './conversation-panel-screen'
import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
} from './runtime-screen-fixture'
import { settleFrames as settle } from './settle-dom'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

/** `fictional-source` on its Graph, with one piece of given work under Work, held by `holder`. */
async function onTheGraph(holder: string) {
  const workGivenBy: RuntimeBridge['workGivenBy'] = async () => ({
    rows: [
      {
        piece: 'given',
        label: 'W1.4',
        title: 'Weigh the flour',
        state: 'working',
        givenToProfile: 'worker',
        holder,
        givenAt: 1,
      },
    ],
    walk: 'every-conversation-this-one-gave-work-to',
    ledgers: 1,
    rowsUnread: 0,
  })
  Object.assign(window.api.runtime, { workGivenBy })
  const m = await openAgentPanel(RuntimeScreen, true)
  m.q('drawer-tab-work').click()
  await expect.poll(() => m.all('work-row-open').length).toBe(1)
  m.q('main-tab-graph').click()
  await settle()
  const chosen = () =>
    ['conversation', 'tasks', 'graph'].filter(
      (one) => m.q(`main-tab-${one}`).getAttribute('aria-selected') === 'true',
    )
  expect(chosen()).toEqual(['graph'])
  return { m, chosen, cast: useWhoCalledWhom() }
}

it.each(['fictional-target', 'not-yet-read'])(
  'shows the conversation of %s itself, and Back returns to the Graph',
  async (holder) => {
    const { m, chosen, cast } = await onTheGraph(holder)
    m.q('work-row-open').click()
    await expect.poll(() => cast.shownConversation.value).toBe(holder)
    await settle()
    expect(chosen()).toEqual(['conversation'])
    m.q('nav-back').click()
    await expect.poll(() => cast.shownConversation.value).toBe('fictional-source')
    await settle()
    expect(chosen()).toEqual(['graph'])
  },
)

it('keeps the tab when the conversation could not be opened', async () => {
  const { m, chosen, cast } = await onTheGraph('not-yet-read')
  runtime.look.mockRejectedValueOnce(new Error('A fictional refusal'))
  const asked = runtime.look.mock.calls.length
  m.q('work-row-open').click()
  await expect.poll(() => runtime.look.mock.calls.length).toBe(asked + 1)
  await settle()
  expect(cast.shownConversation.value).toBe('fictional-source')
  expect(chosen()).toEqual(['graph'])
})

it('keeps the chosen tab for a press that names none', async () => {
  const { chosen, cast } = await onTheGraph('fictional-target')
  cast.goTo.value?.('fictional-target')
  await expect.poll(() => cast.shownConversation.value).toBe('fictional-target')
  await settle()
  expect(chosen()).toEqual(['graph'])
})
