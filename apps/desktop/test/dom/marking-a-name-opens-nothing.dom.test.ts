import { cdp, userEvent } from 'vitest/browser'
import type {} from '@vitest/browser-playwright'
import { afterEach, expect, it, vi } from 'vitest'
import { unmountAll } from './harness'
import { installMain, said, settle, transcript } from './message-path-world'

const ADDRESS = 'https://docs.example.org/guide'
const PATH = 'projects/x/report.md'

afterEach(() => {
  unmountAll()
  vi.restoreAllMocks()
  window.getSelection()?.removeAllRanges()
  delete (window as unknown as { api?: unknown }).api
})

/** Draws a link and a path in one answer, and tells what presses on them opened. */
async function names() {
  const main = installMain()
  const opened = vi.spyOn(window, 'open').mockReturnValue(null)
  const { view } = await transcript([said(`Read [the whole guide](${ADDRESS}) and ${PATH}.`)])
  const opens = () => [
    ...opened.mock.calls.map(([to]) => to),
    ...main.opens.map(({ text }) => text),
  ]
  return { link: view.q('message-link-text'), path: view.q('message-path-text'), opens }
}

/** A real drag over the middle of `element`, as a person marks a part of it. */
async function dragOver(element: HTMLElement): Promise<string> {
  // A font that arrives during the drag moves the words under the mouse, and nothing stays marked.
  await document.fonts.ready
  const mouse = await cdp()
  const frame = window.frameElement?.getBoundingClientRect()
  const scale = frame ? frame.width / window.innerWidth : 1
  const { left, top, width, height } = element.getBoundingClientRect()
  const send = (type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', part: number) =>
    mouse.send('Input.dispatchMouseEvent', {
      type,
      x: (frame?.left ?? 0) + (left + width * part) * scale,
      y: (frame?.top ?? 0) + (top + height / 2) * scale,
      button: 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      clickCount: type === 'mouseMoved' ? 0 : 1,
    })
  await send('mousePressed', 0.1)
  for (const part of [0.3, 0.6, 0.9]) await send('mouseMoved', part)
  await send('mouseReleased', 0.9)
  await settle()
  return window.getSelection()?.toString() ?? ''
}

it.each(['link', 'path'] as const)('marking a part of a %s opens nothing', async (which) => {
  const drawn = await names()
  const marked = await dragOver(drawn[which])
  expect(marked.length).toBeGreaterThan(4)
  expect(drawn[which].textContent).toContain(marked)
  expect(drawn.opens()).toEqual([])
  // A plain click on the marked words lets go of them and opens.
  await userEvent.click(drawn[which])
  await settle()
  expect(drawn.opens()).toEqual([which === 'link' ? ADDRESS : PATH])
})

it('a click with Shift marks up to there and opens nothing', async () => {
  const { link, path, opens } = await names()
  window.getSelection()!.setPosition(link.firstChild, 1)
  await userEvent.click(path, { modifiers: ['Shift'] })
  await settle()
  expect(window.getSelection()!.isCollapsed).toBe(false)
  expect(opens()).toEqual([])
})

it('Enter opens a name whatever is marked', async () => {
  const { link, path, opens } = await names()
  window.getSelection()!.selectAllChildren(link)
  path.focus()
  await userEvent.keyboard('{Enter}')
  await settle()
  expect(opens()).toEqual([PATH])
})
