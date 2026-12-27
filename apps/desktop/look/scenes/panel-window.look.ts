import { META } from '../../test/dom/harness'
import { nextTick } from 'vue'
import { defineComponent, h } from 'vue'
import { expect, vi } from 'vitest'
import { commands, page } from 'vitest/browser'
import { scene } from '../capture'
import { windowAtItsRailWidth, settle } from '../fixtures/window'
import { wearTheme } from '../fixtures/themes'
import { provideConversationStars } from '../../src/renderer/src/composables/useConversationStars'
vi.mock('../../src/shared/asset-url', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/shared/asset-url')>(),
  assetUrl: () => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="720" height="480" viewBox="0 0 720 480"><rect width="720" height="480" fill="#fef3dc"/><circle cx="360" cy="180" r="95" fill="#edbe75"/><path d="M286 188q4-83 74-80t74 80z" fill="#a94723"/><path d="M315 160l21-36m10 36 21-36m10 36 21-36" stroke="#ffe4bd" stroke-width="9" stroke-linecap="round"/><text x="360" y="342" fill="#532315" font-size="56" font-family="serif" text-anchor="middle">The Corner Bakery</text><text x="360" y="395" text-anchor="middle" fill="#75392a" font-size="20" font-family="sans-serif" letter-spacing="3">FRESH EVERY MORNING</text></svg>'),
}))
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
      for (const mode of ['preview','image'] as string[]) {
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
              drawerTab: 'changes',
              drawerOpen: mode !== 'closed',
              onReadResource: async (resourceId:string) => ({ok:true, resourceId, name:'menu.md', path:'/work/menu.md', form:'markdown', bytes:395, text:"# Weekend menu\n\n**Saturday & Sunday** \u00b7 8 am to 2 pm\n\nFresh bread comes out at eight. Pastries follow at nine.\n\n## From the oven\n\n| Bread | Price |\n| --- | ---: |\n| Country sourdough | $6 |\n| Olive focaccia | $5 |\n| Seeded rye | $7 |\n\n## Pastries\n\n| Pastry | Price |\n| --- | ---: |\n| Almond croissant | $4 |\n| Cardamom bun | $3 |\n| Lemon tart | $5 |\n\nAsk us about allergens before ordering."}),
              onRevealResource: async () => ({ok:true}),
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
              ...[1, 2].map(
                (i) =>
                  [
                    {
                      type: 'image',
                      imageId: 'picture_' + i,
                      path: '/work/menu-' + i + '.png',
                      prompt: 'Weekend menu examples',
                    },
                    now - 480000,
                  ] as never,
              ),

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

        const rect = (key: string) => mounted.q(key).getBoundingClientRect()
        const stream = mounted.host.querySelector('.live-transcript')!
        const wanted = width === 860 ? 394 : width === 1320 ? 440 : 530
        if (mode === 'closed') {
          const header = rect('session-header'),
            transcript = stream.getBoundingClientRect()
          expect(mounted.all('session-drawer')).toHaveLength(0)
          expect(mounted.all('show-conversation-files')).toHaveLength(1)
          records.push({ mode, theme, width, header, transcript, drawer: { width: wanted } })
          await commands.saveLook(
            'pictures/' + theme + width + mode + '.png',
            await page.screenshot({ save: false }),
          )
          mounted.unmount()
          continue
        }
        const handle = mounted.q('drawer-divider')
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
        const fold = (id: string) =>
          mounted.q(id).querySelector<HTMLButtonElement>('.head > button')!
        if (
          fold('card-files').getAttribute('aria-expanded') !== (mode === 'preview' ? 'true' : 'false')
        )
          fold('card-files').click()
        if (mode === 'changes') fold('files-changes').click()
        await settle()
        expect(mounted.all('panel-asset')).toHaveLength(2)
        expect(mounted.all('card-file')).toHaveLength(4)
        if(mode === 'image') {
        if (fold('panel-assets').getAttribute('aria-expanded') !== 'true') fold('panel-assets').click()
        await settle()
        mounted.all('panel-asset')[0]!.click()
        await settle()
        const viewer = document.querySelector<HTMLElement>('[data-cy="image-viewer"]')!
        expect(viewer.querySelectorAll('.viewer-head')).toHaveLength(1)
        await viewer.querySelector('img')!.decode()
        } else {
          const file=mounted.all('card-file')[0]!
          file.focus()
          file.click()
          await settle()
          expect(mounted.q('panel-preview').contains(mounted.q('doc-view-raw'))).toBe(true)
        }
        expect(mounted.all('overlay-host')).toHaveLength(0)
        const header = rect('session-header'),
          drawer = rect('session-drawer'),
          reading = rect('reading-surface'),
          transcript = stream.getBoundingClientRect()
        const body = mounted.q('panel-preview')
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
        const head=body.querySelector<HTMLElement>('.viewer-head')!
        expect(head.scrollWidth).toBeLessThanOrEqual(head.clientWidth)
        body.querySelector<HTMLButtonElement>('[data-cy="close-overlay"]')!.click()
        await settle()
        expect(mounted.all('panel-preview')).toHaveLength(0)
        mounted.unmount()
      }
    }
  await commands.saveLook('pictures/measurements.json', btoa(JSON.stringify(records)))
})
