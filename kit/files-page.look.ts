import { defineComponent, h } from 'vue'
import { commands, page } from 'vitest/browser'
import { scene } from '../capture'
import { createFilesLibrary, provideFilesLibrary } from '../../src/renderer/src/composables/useFilesLibrary'
import { filesLibraryReplies } from '../../test/fixtures/files-library-replies'
import { settle, windowAtItsRailWidth } from '../fixtures/window'
import { wearTheme } from '../fixtures/themes'


scene('files-page', async (stage) => {
  for (const theme of ['crew-night', 'brocrew'] as const)
    for (const width of [1600, 1320, 860])
      for (const state of width === 860 ? ['closed'] : ['closed', 'open', 'panel']) {
        wearTheme(theme)
        await page.viewport(width, 840)
        const fixture = filesLibraryReplies()
        const m = await windowAtItsRailWidth(
          { ...stage, width, height: 840, mount: (c, p) => stage.mount(defineComponent(() => {
            provideFilesLibrary(createFilesLibrary({ read: fixture.read, workspace: () => 'made-up', selected: () => 'brobot', conversationName: () => 'Bakery website' }))
            return () => h(c as never, p)
          }), {}, { width, height: 840 }) },
          { titleBar: true, pane: { drawerOpen: state !== 'closed' } },
        )
        // The width the approved panel has here: 508 of 1320, 530 of 1600.
        if (state === 'panel') (m.q('session-drawer').parentElement as HTMLElement).style.setProperty('--drawer-w-min', width === 1320 ? '508px' : '530px')
        if (state === 'panel') (m.q('session-drawer').parentElement as HTMLElement).style.setProperty('--transcript-comfort', '560px')
        m.q('main-tab-files').click()
        await settle()
        await settle()
        const px = (e: Element | null) => { if (!e) return null; const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10) }
        const name = `${theme === 'crew-night' ? 'dark' : 'light'}${width}files-${state}`
        const all: Record<string, unknown> = {}
        for (const s of ['.main-files', '.files-library', '.search', '.scope-row', '.filter-row', '.results', '.file-items li', '.session-drawer']) all[s] = px(m.host.querySelector(s))
        console.log('PX ' + name + ' ' + JSON.stringify(all))
        await commands.saveLook(`pictures/${name}.png`, await page.screenshot({ save: false }))
        m.unmount()
      }
})
