import { useWhoCalledWhom, screenFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { META } from '../../test/dom/harness'
import { defineComponent, h } from 'vue'
import { expect, vi } from 'vitest'
import { commands, page } from 'vitest/browser'
import { scene } from '../capture'
import { windowAtItsRailWidth, settle } from '../fixtures/window'
import { wearTheme } from '../fixtures/themes'
import { provideConversationStars } from '../../src/renderer/src/composables/useConversationStars'
vi.mock('../../src/shared/asset-url', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/shared/asset-url')>()),
  assetUrl: () =>
    'data:image/svg+xml;charset=utf-8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="480" viewBox="0 0 720 480"><rect width="720" height="480" fill="#fef3dc"/><circle cx="360" cy="180" r="95" fill="#edbe75"/><path d="M286 188q4-83 74-80t74 80z" fill="#a94723"/><path d="M315 160l21-36m10 36 21-36m10 36 21-36" stroke="#ffe4bd" stroke-width="9" stroke-linecap="round"/><text x="360" y="342" fill="#532315" font-size="56" font-family="serif" text-anchor="middle">The Corner Bakery</text><text x="360" y="395" text-anchor="middle" fill="#75392a" font-size="20" font-family="sans-serif" letter-spacing="3">FRESH EVERY MORNING</text></svg>',
    ),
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
scene('panel-examples', async (stage) => {
  const records = []
  for (const theme of ['crew-night', 'brocrew'] as const)
    for (const width of [1600, 1320, 860]) {
      for (const mode of [
        'files',
        'changes',
        'closed',
        'longnames',
        'emptyfiles',
        'emptywork',
      ] as const) {
        const empty = mode === 'emptywork' || mode === 'emptyfiles'
        const long = mode === 'longnames'
        const title =
          'Weekend bakery menu, supplier notes and special orders for the winter street market'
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
              drawerTab: mode === 'emptywork' ? 'work' : 'changes',
              named: long ? { label: 'W1', title } : null,
              drawerOpen: mode !== 'closed',
              onReadResource: async () => ({ ok: false }),
              work: {
                conversation: META.sessionId,
                walk: {
                  walk: 'every-conversation-this-one-gave-work-to',
                  rows: empty
                    ? []
                    : [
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
                  ledgers: empty ? 0 : 2,
                  rowsUnread: 0,
                },
                answered: true,
                at: now,
              },
              onRevealPath: async () => ({ ok: true }),
              taskPageSource,
              archive: async () => ({ ok: true }),
            },
            more: empty
              ? [
                  [
                    {
                      type: 'user_turn',
                      text: 'What should we check before publishing the weekend menu?',
                    },
                    now - 300000,
                  ],
                  [
                    {
                      type: 'assistant_message',
                      text: 'Start with opening hours and prices. Then check the phone layout.',
                    },
                    now - 120000,
                  ],
                ]
              : [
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

        if (long || empty) {
          const facts = useWhoCalledWhom()
          const files = facts.cardFiles.value!
          const cast = facts.reading.value!
          const read = cast.read!
          const name =
            'weekend-bakery-menu-with-supplier-prices-and-special-orders-for-the-winter-street-market.pdf'
          screenFacts().update({
            cardFiles: {
              ...files,
              files: empty ? [] : files.files.map((f, i) => (i ? f : { ...f, name, title: name })),
            },
            ...(empty
              ? {
                  reading: {
                    ...cast,
                    read: {
                      ...read,
                      children: { ...read.children, rows: [], ledgers: 0 },
                      workGivenOut: { ...read.workGivenOut, rows: [], ledgers: 0 },
                    },
                  },
                }
              : {}),
          })
          await settle()
        }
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
            'pictures/examples/' + theme + width + mode + '.png',
            await page.screenshot({ save: false }),
          )
          mounted.unmount()
          continue
        }
        expect(rect('session-drawer').width).toBe(wanted)
        if (mode === 'emptywork') {
          expect(mounted.all('work-empty')).toHaveLength(1)
          expect(mounted.all('work-rows')).toHaveLength(0)
        } else {
          const fold = (id: string) =>
            mounted.q(id).querySelector<HTMLButtonElement>('.head > button')!
          if (
            fold('card-files').getAttribute('aria-expanded') !==
            (mode === 'changes' ? 'false' : 'true')
          )
            fold('card-files').click()
          if (mode === 'changes') fold('files-changes').click()
          await settle()
          expect(mounted.all('panel-asset')).toHaveLength(empty ? 0 : 2)
          expect(mounted.all('card-file')).toHaveLength(empty ? 0 : 4)
          if (empty) expect(mounted.q('session-files').innerText).toContain('No files yet')
          if (long) {
            expect(mounted.q('session-header').innerText).toContain('Weekend bakery')
            expect(mounted.q('session-files').textContent).toContain('special-orders')
          }
        }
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
          'pictures/examples/' + theme + width + mode + '.png',
          await page.screenshot({ save: false }),
        )
        expect(data.overflow).toBeLessThanOrEqual(1)
        expect(drawer.width).toBeCloseTo(wanted, 0)
        expect(transcript.height).toBeCloseTo(473)
        const strip = mounted.q('drawer-tabs')
        expect(strip.scrollWidth).toBeLessThanOrEqual(strip.clientWidth)
        if (empty) expect(mounted.all('drawer-tab-work-count')).toHaveLength(0)
        else expect(mounted.q('drawer-tab-work-count').textContent?.trim()).toBe('1')
        mounted.unmount()
      }
    }
  await commands.saveLook('pictures/examples/measurements.json', btoa(JSON.stringify(records)))
})
