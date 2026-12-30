import { expect } from 'vitest'
import { nextTick, type Component } from 'vue'
import { sessions, runtime } from './runtime-screen-fixture'
import { idlePanel } from './sub-agents-idle-fixture'
import { mount, META } from './harness'

/** The screen with `fictional-source` open (and `fictional-target` beside it), back on its panel. */
export async function openPanel(screen: Component, withSecond = false) {
  runtime.attachOpen.mockResolvedValueOnce([
    ...(withSecond
      ? [
          {
            ...META,
            sessionId: 'fictional-target',
            handover: 'attached' as const,
            history: { entries: [], from: 0, hasOlder: false, turnAligned: true },
          },
        ]
      : []),
    {
      ...META,
      sessionId: 'fictional-source',
      handover: 'attached',
      history: { entries: [], from: 0, hasOlder: false, turnAligned: true },
    },
  ])
  await sessions.attachOpen()
  const mounted = mount(screen, {})
  mounted.q('new-conversation').click()
  await nextTick()
  mounted.q('nav-back').click()
  return mounted
}

/** A relationship answer for `fictional-source` with `count` idle children. */
export function panelRead(count = 1) {
  const read = idlePanel(count).reading.read
  return { ...read, conversation: 'fictional-source' }
}

export async function openAgentPanel(root: Component, withSecond = false) {
  const screen = await openPanel(root, withSecond)
  await expect.poll(() => screen.all('drawer-tab-open').length).toBe(1)
  screen.q('drawer-tab-open').click()
  return screen
}
