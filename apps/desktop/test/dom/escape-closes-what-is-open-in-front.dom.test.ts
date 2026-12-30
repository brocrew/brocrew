import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  sessions,
} from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { defineComponent, h, nextTick } from 'vue'
import PauseControls from '../../src/renderer/src/components/PauseControls.vue'
import SessionHeader from '../../src/renderer/src/components/SessionHeader.vue'
import TitleUsage from '../../src/renderer/src/components/TitleUsage.vue'
import { useEscapeStopsTheTurn } from '../../src/renderer/src/composables/useEscapeStopsTheTurn'
import { META, mount, visible, type Mounted } from './harness'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

/** Escape closes what is open in front. Only with nothing open does it stop the agent at work. */

const stop = vi.fn()

/** Takes Escape as a conversation with an agent at work does. */
const AtWork = defineComponent({
  setup() {
    useEscapeStopsTheTurn(
      () => true,
      () => false,
      stop,
      () => false,
    )
    return () => null
  },
})

beforeEach(async () => {
  installRuntimeScreenFixture()
  stop.mockReset()
  await page.viewport(1320, 840)
})
afterEach(async () => {
  disposeRuntimeScreenFixture()
  await page.viewport(1200, 808)
})

const beside = (component: unknown, props: Record<string, unknown> = {}): Mounted => {
  mount(AtWork, {})
  return mount(component as never, props, { width: 1200, height: 300 })
}
const header = () =>
  beside(SessionHeader, {
    session: META,
    status: 'working',
    facets: { doing: 'working', being: 'live' },
    archive: async () => null,
  })

async function screen(): Promise<Mounted> {
  await sessions.attachOpen()
  mount(AtWork, {})
  const m = mount(RuntimeScreen, {}, { width: 1320, height: 840 })
  await expect.poll(() => m.all('rail-workspace').length).toBe(1)
  return m
}

it.each([
  {
    menu: 'the ⋯ of a conversation',
    on: header,
    press: 'conversation-more',
    shows: 'conversation-more-menu',
  },
  {
    menu: 'the stops beside Pause',
    on: () => beside(PauseControls),
    press: 'pause-more',
    shows: 'stop-now',
  },
  {
    menu: 'the usage in the title bar',
    on: () => beside(TitleUsage),
    press: 'app-usage',
    shows: 'app-usage-cards',
  },
  { menu: 'the workspaces', on: screen, press: 'rail-workspace', shows: 'workspace-menu' },
])('closes $menu and leaves the agent at work, then stops it', async ({ on, press, shows }) => {
  const m = await on()
  const open = () => m.all(shows).some(visible)
  m.q(press).focus()
  m.q(press).click()
  await expect.poll(open).toBe(true)
  await userEvent.keyboard('{Escape}')
  await expect.poll(open).toBe(false)
  expect(stop).not.toHaveBeenCalled()
  await userEvent.keyboard('{Escape}')
  expect(stop).toHaveBeenCalledTimes(1)
})

it('closes the updates also after the keyboard has left them', async () => {
  const m = await screen()
  m.q('rail-version').click()
  await expect.poll(() => m.all('updates-menu').length).toBe(1)
  ;(document.activeElement as HTMLElement).blur()
  await userEvent.keyboard('{Escape}')
  await expect.poll(() => m.all('updates-menu').length).toBe(0)
  expect(stop).not.toHaveBeenCalled()
})

it('held down, it closes the menu and nothing more, and the next press stops the agent', async () => {
  const m = header()
  const repeats: boolean[] = []
  const hear = (event: KeyboardEvent) => void repeats.push(event.repeat)
  window.addEventListener('keydown', hear)
  m.q('conversation-more').click()
  await expect.poll(() => m.all('conversation-more-menu').some(visible)).toBe(true)
  await userEvent.keyboard('{Escape>4/}')
  window.removeEventListener('keydown', hear)
  expect(repeats).toEqual([false, true, true, true])
  await expect.poll(() => m.all('conversation-more-menu').some(visible)).toBe(false)
  expect(stop).not.toHaveBeenCalled()
  await userEvent.keyboard('{Escape>4/}')
  expect(stop).toHaveBeenCalledTimes(1)
})

it('stops the agent at once where a click has just closed the menu', async () => {
  const m = header()
  m.q('conversation-more').click()
  await expect.poll(() => m.all('conversation-more-menu').some(visible)).toBe(true)
  await userEvent.click(m.q('conversation-title'))
  await userEvent.keyboard('{Escape}')
  expect(stop).toHaveBeenCalledTimes(1)
})

it('stops the agent where the only open menu is on a page out of sight', async () => {
  mount(AtWork, {})
  const Page = defineComponent({
    props: { shown: Boolean },
    setup: (props) => () =>
      h('div', { style: { display: props.shown ? '' : 'none' } }, h(PauseControls)),
  })
  const m = mount(Page, { shown: true }, { width: 900, height: 300 })
  m.q('pause-more').click()
  await expect.poll(() => m.all('stop-now').some(visible)).toBe(true)
  m.host.querySelector<HTMLElement>('div')!.style.display = 'none'
  await nextTick()
  expect(document.querySelectorAll(':popover-open')).toHaveLength(1)
  await userEvent.keyboard('{Escape}')
  expect(stop).toHaveBeenCalledTimes(1)
})
