import { defineComponent, h } from 'vue'
import { commands, page } from 'vitest/browser'
import { scene } from '../capture'
import { settle, windowAtItsRailWidth } from '../fixtures/window'
import { wearTheme } from '../fixtures/themes'

const now = Date.now()
const said = (text: string, ago: number) =>
  [{ type: 'assistant_message', text }, now - ago * 60_000] as [unknown, number]
const asked = (text: string, ago: number) =>
  [{ type: 'user_turn', text }, now - ago * 60_000] as [unknown, number]
const TALK = [
  said('The home page is ready. I used the blue from the shop sign.', 28),
  asked('Can we put the opening hours above the menu?', 21),
  said('Yes. I put Saturday and Sunday at the top. Bread comes out at eight and pastries at nine.', 16),
  asked('Show me the weekend menu and the page for the bakery.', 5),
  said('Here’s the draft menu. I kept the prices together so they’re easy to check.\n\n[Weekend menu](menu.md) · [Bakery page](bakery.html)', 2),
]
const BUSY = [asked('Please check the prices once more.', 1), [{ type: 'status', state: 'working' }, now - 40_000] as [unknown, number], [{ type: 'activity', phase: 'thinking', detail: '' }, now - 30_000] as [unknown, number]]
const states: Record<string, { pane?: Record<string, unknown>; more?: [unknown, number][]; agentState?: unknown }> = {
  idle: {},
  long: { pane: { draft: 'Please add these to the list:\n'.concat('one more loaf\n'.repeat(12)) + 'That is all.' } },
  busy: { more: BUSY, agentState: { is: 'active' } },
  typed: { more: BUSY, agentState: { is: 'active' }, pane: { draft: 'And the opening hours too, please.' } },
}
scene('compact-layout', async (stage) => {
  for (const theme of ['crew-night', 'brocrew'] as const)
    for (const width of [1600, 1320, 860])
      for (const place of ['closed', 'open', 'panel'])
        for (const [state, extra] of Object.entries(states)) {
          const drawerOpen = place !== 'closed'
          if (place === 'panel' && (width !== 1320 || state === 'idle')) continue
          if (state !== 'idle' && (theme !== 'crew-night' || width === 1600)) continue
          wearTheme(theme)
          await page.viewport(width, 840)
          const m = await windowAtItsRailWidth(
            { ...stage, width, height: 840, mount: (c, p) => stage.mount(defineComponent(() => () => h(c as never, p)), {}, { width, height: 840 }) },
            { titleBar: true, more: [...TALK, ...(extra.more ?? [])], agentState: extra.agentState as never, pane: { drawerOpen, ...extra.pane } },
          )
          if (place === 'panel') for (const [k, v] of [['--drawer-w-min', '508px'], ['--transcript-comfort', '560px']]) (m.q('session-drawer').parentElement as HTMLElement).style.setProperty(k, v)
          await settle()
          const list = m.q('transcript')
          list.scrollTop = list.scrollHeight
          await settle()
          const px = (e: Element | null) => { if (!e) return null; const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10) }
          const name = `${theme === 'crew-night' ? 'dark' : 'light'}${width}${place}-${state}`
          const all: Record<string, unknown> = {}
          for (const s of ['.session-header', '.main-tabs', '[data-cy=transcript]', '.composer-wrap', 'form.composer', 'form.composer textarea', 'form.composer .actions', '.composer-hint', '.session-drawer']) all[s] = px(m.host.querySelector(s))
          console.log('PX ' + name + ' ' + JSON.stringify(all))
          await commands.saveLook(`pictures/${name}.png`, await page.screenshot({ save: false }))
          m.unmount()
        }
})
