import { expect } from 'vitest'
import { META, mount, type Mounted } from './harness'
import { runtime, sessions } from './runtime-screen-fixture'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

/** The Team page, on its graph. */
export async function theTeamGraph(): Promise<Mounted> {
  const m = mount(RuntimeScreen, {})
  // The window has the focus before, as with a person: coming to it later reads the graph again.
  m.q('rail-team').focus()
  m.q('rail-team').click()
  await expect.poll(() => m.all('team-tab-forest').length).toBe(1)
  m.q('team-tab-forest').click()
  return m
}

/** A running conversation, `fictional-source`, on its own graph. */
export async function aConversationsGraph(): Promise<Mounted> {
  runtime.attachOpen.mockResolvedValueOnce([
    {
      ...META,
      sessionId: 'fictional-source',
      handover: 'attached',
      history: { entries: [], from: 0, hasOlder: false, turnAligned: true },
    },
  ])
  expect(await sessions.attachOpen()).toEqual(['fictional-source'])
  const m = mount(RuntimeScreen, {})
  await expect.poll(() => m.all('main-tab-graph').length).toBe(1)
  m.q('main-tab-graph').click()
  return m
}
