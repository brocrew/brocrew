import { defineComponent, h } from 'vue'
import { expect } from 'vitest'
import { commands, page } from 'vitest/browser'
import { scene } from '../capture'
import { windowAtItsRailWidth, settle } from '../fixtures/window'
import { wearTheme } from '../fixtures/themes'
import { provideConversationStars } from '../../src/renderer/src/composables/useConversationStars'
const now = Date.now()
const taskPageSource = {
  revision: 1,
  setRules: async () => {},
  read: async ({ sessionId }) => ({
    ok: true,
    conversation: sessionId,
    currentRules: {
      text: 'Keep the bakery colours. Check each page on a phone.',
      by: 'person',
      at: now - 600000,
    },
    current: {
      kind: 'held',
      piece: 'work_0',
      label: 'W1',
      title: 'Bakery website',
      brief: 'Build the bakery website with the team.',
      giver: 'pm',
      state: 'working',
      givenAt: now - 3600000,
      statusLine: { text: 'The menu is ready for review.', at: now - 60000 },
    },
    other: [],
    counts: { active: 1, open: 0, closed: 2 },
    next: null,
    rowsUnread: 0,
    ledgersSkipped: 0,
  }),
}
scene('panel-window', async (stage) => {
  const records = []
  for (const theme of ['crew-night', 'brocrew'] as const)
    for (const width of [1600, 1320, 860]) {
      wearTheme(theme)
      await page.viewport(width, 840)
      const mounted = await windowAtItsRailWidth(
        {
          ...stage,
          width,
          height: 840,
          mount: (component, props) =>
            stage.mount(
              defineComponent({
                setup() {
                  const stars = provideConversationStars({
                    listStarredConversations: async () => [],
                  })
                  void stars.refresh()
                  return () => h(component as never, props)
                },
              }),
              {},
              { width, height: 840 },
            ),
        },
        {
          titleBar: true,
          pane: { taskPageSource, archive: async () => ({ ok: true }) },
          more: [
            [
              { type: 'user_turn', text: 'Show me the weekend menu and the page for the bakery.' },
              now - 300000,
            ],
            [
              {
                type: 'assistant_message',
                text: 'Here’s the draft menu. I kept the prices together so they’re easy to check.\n\n[Weekend menu](menu.md) · [Bakery page](bakery.html)',
              },
              now - 120000,
            ],
          ],
        },
      )
      await settle()
      const rect = (key: string) => mounted.q(key).getBoundingClientRect()
      const header = rect('session-header'),
        drawer = rect('session-drawer'),
        reading = rect('reading-surface')
      const transcript = mounted.host.querySelector('.live-transcript')!.getBoundingClientRect()
      const geometry = {
        theme,
        width,
        header,
        drawer,
        reading,
        transcript,
        actions: mounted.all('conversation-star').length,
      }
      console.log(JSON.stringify(geometry))
      records.push(geometry)
      await commands.saveLook(
        'pictures/' + theme + width + '.png',
        await page.screenshot({ save: false }),
      )
      expect(drawer.top).toBeCloseTo(header.top)
      expect(header.right).toBeCloseTo(drawer.left)
      expect(rect('session-shelf').right).toBeCloseTo(drawer.left)
      expect(reading.width).toBeGreaterThanOrEqual(560)
      mounted.unmount()
    }
  await commands.saveLook('pictures/measurements.json', btoa(JSON.stringify(records)))
})
