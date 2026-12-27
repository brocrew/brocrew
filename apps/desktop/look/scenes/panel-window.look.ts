import { META } from '../../test/dom/harness'
import { nextTick } from 'vue'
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
  read: async ({ sessionId }: { sessionId: string }) => ({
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
      for (const mode of ['jobs', 'work'] as const) {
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
            pane: {
              drawerTab: mode === 'work' ? 'work' : 'open',
              work: {
                conversation: META.sessionId,
                walk: {
                  walk: 'every-conversation-this-one-gave-work-to',
                  rows: [
                    {
                      piece: 'work_1',
                      label: 'W1.2',
                      title: 'Landing page header',
                      state: 'working',
                      givenToProfile: 'designer',
                      givenAt: now - 600000,
                    },
                    {
                      piece: 'work_2',
                      label: 'W1.3',
                      title: 'Contact form',
                      state: 'answered',
                      givenToProfile: 'developer',
                      givenAt: now - 1080000,
                    },
                  ],
                  ledgers: 2,
                  rowsUnread: 0,
                },
                answered: true,
                at: now,
              },
              onRevealPath: async () => ({ ok: true }),
              taskPageSource,
              archive: async () => ({ ok: true }),
            },
            more: [
              [
                {
                  type: 'user_turn',
                  text: 'Show me the weekend menu and the page for the bakery.',
                },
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

        const handle = mounted.q('drawer-divider')
        const rect = (key: string) => mounted.q(key).getBoundingClientRect()
        const stream = mounted.host.querySelector('.live-transcript')!
        const wanted = width === 860 ? 394 : width === 1320 ? 440 : 530
        const adjust = wanted - rect('session-drawer').width
        const pointer = async (type: string, x: number) => {
          handle.dispatchEvent(
            new PointerEvent(type, { isPrimary: true, button: 0, pointerId: 1, clientX: x }),
          )
          await nextTick()
        }
        handle.setPointerCapture = () => {}
        await pointer('pointerdown', 600)
        await pointer('pointermove', 600 - adjust)
        await pointer('pointerup', 600 - adjust)
        await settle()
        const header = rect('session-header'),
          drawer = rect('session-drawer'),
          reading = rect('reading-surface'),
          transcript = stream.getBoundingClientRect()
        const body = mounted.host.querySelector<HTMLElement>('.drawer-body')!
        const data = {
          mode,
          theme,
          width,
          drawer,
          reading,
          header,
          transcript,
          overflow: body.scrollWidth - body.clientWidth,
        }
        records.push(data)
        await commands.saveLook(
          'pictures/' + theme + width + mode + '.png',
          await page.screenshot({ save: false }),
        )
        expect(data.overflow).toBeLessThanOrEqual(1)
        expect(drawer.width).toBeCloseTo(wanted, 0)
        expect(transcript.height).toBeCloseTo(473)
        const strip = mounted.q('drawer-tabs')
        expect(strip.scrollWidth).toBeLessThanOrEqual(strip.clientWidth)
        expect(mounted.q('drawer-tab-work-count').textContent?.trim()).toBe('1')
        expect(mounted.all('working-together')).toHaveLength(mode === 'work' ? 1 : 0)
        expect(mounted.all('session-bot')).toHaveLength(mode === 'jobs' ? 1 : 0)
        mounted.unmount()
      }
    }
  await commands.saveLook('pictures/measurements.json', btoa(JSON.stringify(records)))
})
