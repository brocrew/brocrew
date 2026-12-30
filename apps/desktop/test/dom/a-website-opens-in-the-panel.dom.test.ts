import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { h, ref, shallowRef } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import OverlayHost from '../../src/renderer/src/components/OverlayHost.vue'
import { mount, paneProps, record, unmountAll } from './harness'
import { installMain, said, settle } from './message-path-world'

const HARBOUR = 'https://harbour.example/tides'

/** What Electron's element can do; here it only notes what it was asked. */
interface Website extends HTMLElement {
  loadURL(url: string): Promise<void>
  goBack(): void
  canGoBack(): boolean
}

const opened = vi.fn(() => null)
beforeEach(() => {
  opened.mockClear()
  vi.spyOn(window, 'open').mockImplementation(opened)
})
afterEach(() => {
  unmountAll()
  vi.restoreAllMocks()
  Reflect.deleteProperty(window, 'api')
})

async function pane(more: Record<string, unknown> = {}) {
  installMain()
  const props = paneProps(more)
  const shown = shallowRef(record([said(`See [the tides](${HARBOUR}).`)]))
  const popup = ref(false)
  const view = mount(
    () => [
      h(ConversationPane, { ...props, record: shown.value }),
      popup.value ? h(OverlayHost, { label: 'A popup' }) : null,
    ],
    {},
    { width: 1200, height: 800 },
  )
  await settle()
  const press = async (name: string) => {
    view.q(name).click()
    await settle()
  }
  const website = () => view.all('website-page')[0] as Website | undefined
  /** The globe, and what the website does from then on. */
  const beside = async () => {
    await press('message-link-beside')
    const asked: string[] = []
    let back = false
    Object.assign(website()!, {
      loadURL: async (url: string) => void asked.push(url),
      goBack: () => void asked.push('back'),
      canGoBack: () => back,
    })
    const tells = async (name: string, facts: Record<string, unknown>, canGoBack = false) => {
      back = canGoBack
      website()!.dispatchEvent(Object.assign(new Event(name), facts))
      await settle()
    }
    return { asked, tells }
  }
  const address = () => view.q('website-address') as HTMLInputElement
  return { view, shown, popup, press, website, beside, address }
}

it('opens a website beside the conversation from its globe, and in the browser from its name', async () => {
  const { view, press, website, beside, address } = await pane()
  await press('message-link-text')
  expect(opened.mock.calls).toEqual([[HARBOUR, '_blank', 'noopener']])
  expect(website()).toBeUndefined()
  await beside()
  expect(opened).toHaveBeenCalledOnce()
  expect(view.q('panel-preview').contains(website()!)).toBe(true)
  expect([website()!.getAttribute('src'), address().value]).toEqual([HARBOUR, HARBOUR])
})

it('goes on with the website: its links, Back, another address, and the browser', async () => {
  const { view, press, beside, address } = await pane()
  const { asked, tells } = await beside()
  const back = view.q('website-back') as HTMLButtonElement
  expect(back.disabled).toBe(true)
  const MAP = 'https://harbour.example/map'
  await tells('did-navigate', { url: MAP }, true)
  await tells('did-navigate-in-page', { url: 'https://other.example/', isMainFrame: false }, true)
  expect([address().value, back.disabled]).toEqual([MAP, false])
  await press('website-back')
  await press('website-browser')
  expect(opened).toHaveBeenLastCalledWith(MAP, '_blank', 'noopener')
  address().focus()
  await tells('did-navigate', { url: HARBOUR })
  await userEvent.keyboard('{Tab}')
  expect(address().value, 'a focused address with no edits follows navigation').toBe(HARBOUR)
  await userEvent.fill(address(), MAP)
  await tells('did-navigate', { url: MAP })
  await tells('did-navigate-in-page', { url: `${MAP}#today` })
  expect(address().value, 'the edit survives two navigations').toBe(MAP)
  await userEvent.fill(address(), 'boats.example')
  await tells('did-navigate', { url: MAP })
  expect(address().value, 'what one is writing stays').toBe('boats.example')
  await userEvent.keyboard('{Enter}')
  expect(asked).toEqual(['back', 'https://boats.example'])
  await tells('did-navigate', { url: 'https://boats.example/' })
  expect(address().value).toBe('https://boats.example/')
})

it('says that a website didn’t load, but not of a part of it or of one left for another', async () => {
  const { view, beside } = await pane()
  const { tells } = await beside()
  const line = () => view.all('website-not-loaded').length
  const failed = { validatedURL: 'https://gone.example/', isMainFrame: true, errorCode: -105 }
  await tells('did-fail-load', { ...failed, errorCode: -3 })
  await tells('did-fail-load', { ...failed, isMainFrame: false })
  expect(line()).toBe(0)
  await tells('did-fail-load', failed)
  expect(line()).toBe(1)
  await tells('did-navigate', { url: HARBOUR })
  expect(line()).toBe(0)
})

it('ends with Close, another tab and another conversation, and the globe begins it anew', async () => {
  const { shown, press, website, beside } = await pane()
  await beside()
  const first = website()
  await press('message-link-beside')
  expect(website()).toBeDefined()
  expect(website()).not.toBe(first)
  await press('close-overlay')
  expect(website()).toBeUndefined()
  await beside()
  await press('drawer-tab-info')
  expect(website()).toBeUndefined()
  await beside()
  shown.value = { ...record([said('Nothing here.')]), sessionId: 'sess_other' }
  await settle()
  expect(website()).toBeUndefined()
})

it('opens it in the browser where a popup covers the panel, and has no globe without one', async () => {
  const { popup, press, website } = await pane()
  popup.value = true
  await settle()
  await press('message-link-beside')
  expect(opened.mock.calls).toEqual([[HARBOUR, '_blank', 'noopener']])
  expect(website()).toBeUndefined()
  const { view } = await pane({ desktopActions: false })
  expect(view.all('message-link-beside')).toEqual([])
})
