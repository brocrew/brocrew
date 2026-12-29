import { afterEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { nextTick, defineComponent, ref, h } from 'vue'
import type { DrawerTab } from '../../src/renderer/src/lib/drawer'
import { listingOf } from '../lib/listing-of'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { mount, paneProps, windowCleanup } from './harness'

afterEach(windowCleanup())
afterEach(() => localStorage.removeItem('brobot2.drawerWidth'))

async function open(width: number) {
  await page.viewport(width, 800)
  ;(window as { api?: unknown }).api = {
    runtime: {
      listResumable: async () => [],
      listUnresumable: async () => [],
      listConversations: listingOf(async () => []),
    },
  }
  const m = mount(ConversationPane, paneProps({ drawerOpen: true }), { width })
  await nextTick()
  const handle = m.q('drawer-divider')
  const panel = () => m.q('session-drawer').getBoundingClientRect()
  const reading = () => m.q('reading-surface').getBoundingClientRect()
  const key = async (key: string) => {
    handle.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    await nextTick()
  }
  const capture = vi.spyOn(handle, 'setPointerCapture').mockImplementation(() => {})
  const pointer = async (type: string, clientX: number, pointerId = 1) => {
    handle.dispatchEvent(new PointerEvent(type, { pointerId, isPrimary: true, button: 0, clientX }))
    await nextTick()
  }
  return { m, handle, panel, reading, key, pointer, capture }
}

it('drags the left edge, keeps a strip of the conversation and releases the pointer', async () => {
  const { panel, reading, pointer, capture } = await open(1068)
  const start = panel().left
  const height = reading().height
  await pointer('pointerdown', start)
  expect(capture).toHaveBeenCalledWith(1)
  await pointer('pointermove', start - 100, 2)
  expect(panel().width).toBe(440)
  await pointer('pointermove', start + 80)
  expect(panel().width).toBe(360)
  await pointer('pointermove', start - 300)
  expect(reading().width).toBe(360)
  expect(reading().height).toBe(height)
  await pointer('lostpointercapture', start - 300)
  await pointer('pointermove', start)
  expect(panel().width).toBe(708)
  expect(localStorage.getItem('brobot2.drawerWidth')).toBe('708')
})

it('moves with the arrow keys and restores the chosen width after the window grows', async () => {
  const { m, handle, panel, key } = await open(1200)
  const initial = panel().width
  handle.focus()
  await key('ArrowLeft')
  expect(panel().width).toBe(initial + 10)
  await key('ArrowRight')
  expect(panel().width).toBe(initial)
  await key('End')
  expect(panel().width).toBe(840)
  m.host.style.width = '1000px'
  await expect.poll(() => panel().width).toBe(640)
  expect(handle.getAttribute('aria-valuemax')).toBe('640')
  m.host.style.width = '1200px'
  await expect.poll(() => panel().width).toBe(840)
  expect(document.activeElement).toBe(handle)
  await key('Home')
  expect(handle.getAttribute('aria-valuenow')).toBe('360')
  expect(panel().width).toBe(360)
})

it('keeps a floating panel aligned to the header without squeezing the transcript', async () => {
  const { m, handle, panel, reading, key } = await open(796)
  expect(panel().width).toBe(394)
  await key('Home')
  expect(panel().width).toBe(360)
  expect(reading().width).toBe(796)
  expect(m.q('session-header').getBoundingClientRect().right).toBeCloseTo(panel().left)
  await key('End')
  expect(panel().width).toBe(560)
  expect(reading().width).toBe(796)
  expect(panel().top).toBeGreaterThanOrEqual(m.q('session-header').getBoundingClientRect().bottom)
  const edge = handle.getBoundingClientRect()
  expect(edge.left + edge.width / 2).toBeCloseTo(panel().left)
  expect(document.elementFromPoint(panel().left, edge.top + 40)).toBe(handle)
})

it('takes the whole room by a press, and by one more is as wide as before', async () => {
  const { m, panel, key } = await open(1200)
  await key('Home')
  const button = m.q('drawer-whole')
  expect(button.getAttribute('aria-label')).toBe('Full width')
  button.focus()
  button.click()
  await nextTick()
  expect(panel().width).toBe(1200)
  expect(panel().top).toBeGreaterThanOrEqual(m.q('session-header').getBoundingClientRect().bottom)
  expect(button.textContent?.trim()).toBe('Back to conversation')
  expect(button.getAttribute('aria-label')).toBeNull()
  button.click()
  await nextTick()
  expect(panel().width).toBe(360)
  expect(document.activeElement).toBe(button)

  // Escape goes back the same way, and leaves the panel open.
  button.click()
  await nextTick()
  await userEvent.keyboard('{Escape}')
  await expect.poll(() => panel().width).toBe(360)
  expect(localStorage.getItem('brobot2.drawerWidth')).toBe('360')
})

it('takes the whole room when dragged well past its widest, and comes back by the same drag', async () => {
  const { panel, pointer } = await open(1200)
  const start = panel().left
  await pointer('pointerdown', start)
  await pointer('pointermove', 340)
  expect(panel().width).toBe(840)
  await pointer('pointermove', 200)
  expect(panel().width).toBe(1200)
  await pointer('pointermove', 500)
  expect(panel().width).toBe(700)
  await pointer('pointermove', 200)
  await pointer('pointerup', 200)
  expect(panel().width).toBe(1200)

  // Its edge can be taken again where it stands now.
  await pointer('pointerdown', 0)
  await pointer('pointermove', 600)
  await pointer('pointerup', 600)
  expect(panel().width).toBe(600)
})

it('comes back from the whole room by the arrow key, to its widest beside the conversation', async () => {
  const { m, handle, panel, key } = await open(1200)
  m.q('drawer-whole').click()
  await nextTick()
  expect(handle.getAttribute('aria-valuenow')).toBe('1200')
  expect(handle.getAttribute('aria-valuemax')).toBe('1200')
  await key('ArrowLeft')
  expect(panel().width).toBe(1200)
  await key('ArrowRight')
  expect(panel().width).toBe(830)
})

it('keeps the chosen width across remounts, including a visit in a smaller window', async () => {
  localStorage.setItem('brobot2.drawerWidth', '90')
  const first = await open(1068)
  expect(first.panel().width).toBe(440)
  await first.key('End')
  expect(first.panel().width).toBe(708)
  first.m.unmount()

  const small = await open(960)
  expect(small.panel().width).toBe(600)
  small.m.unmount()

  const back = await open(1334)
  expect(back.panel().width).toBe(708)
})

it('opens conversation files in one step from a closed header without moving the transcript', async () => {
  await page.viewport(1068, 800)
  const tab = ref<DrawerTab>('open')
  const shown = ref(false)
  const host = defineComponent(
    () => () =>
      h(
        ConversationPane,
        paneProps({
          drawerOpen: shown.value,
          drawerTab: tab.value,
          onToggleDrawer: () => {
            shown.value = !shown.value
          },
          'onUpdate:drawerTab': (id: DrawerTab) => {
            tab.value = id
          },
        }),
      ),
  )
  const v = mount(host, {}, { width: 1068 })
  await nextTick()
  expect(v.all('session-drawer')).toHaveLength(0)
  const height = v.q('reading-surface').getBoundingClientRect().height
  const files = v.q('show-conversation-files')
  files.focus()
  expect(document.activeElement).toBe(files)
  await page.getByRole('button', { name: 'Files here', exact: true }).click()
  await nextTick()
  expect(v.q('drawer-tab-changes').getAttribute('aria-selected')).toBe('true')
  expect(document.activeElement).toBe(v.q('drawer-tab-changes'))
  expect(v.q('session-files').checkVisibility()).toBe(true)
  expect(v.all('show-conversation-files')).toHaveLength(0)
  expect(v.q('reading-surface').getBoundingClientRect().height).toBe(height)
})
