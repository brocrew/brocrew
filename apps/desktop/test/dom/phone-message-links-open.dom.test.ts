import { afterEach, expect, it, vi } from 'vitest'
import PhoneBrowser from '../../src/renderer/src/phone/PhoneBrowser.vue'
import { renderChatMarkdown } from '../../src/renderer/src/lib/markdown'
import { aPhoneWhoseMacAlsoAnswers, linked } from './phone-fake-mac'
import { mount, unmountAll } from './harness'

afterEach(() => {
  unmountAll()
  vi.unstubAllGlobals()
})

it("a phone message's conversation link shows as available and opens it", async () => {
  localStorage.clear()
  const resolved: string[] = []
  const looked: string[] = []
  const mac = aPhoneWhoseMacAlsoAnswers((body) => {
    if (body.kind === 'resolveLink') {
      resolved.push(String(body.target))
      const value = {
        state: 'available',
        kind: 'conversation',
        title: 'Plan the March trip',
        status: 'idle',
        opens: { sessionId: 'sess-w10' },
      }
      return Promise.resolve(Response.json({ value }))
    }
    if (body.kind === 'look') {
      looked.push(String(body.sessionId))
      return new Promise<Response>(() => {})
    }
    return undefined
  })
  const { host } = mount(PhoneBrowser, {}, { width: 390, height: 844 })
  await expect.poll(() => host.querySelector('nav button:last-child')).not.toBeNull()
  await linked(mac)
  // A message drawn by the shared renderer, as the phone draws every message.
  const message = document.createElement('div')
  message.innerHTML = renderChatMarkdown('Ask W10 about it.')
  host.querySelector('[data-screen="waiting"]')!.append(message)
  const link = () => message.querySelector<HTMLButtonElement>('button[data-brocrew-target]')
  expect(link()).not.toBeNull()
  await expect.poll(() => link()?.dataset.linkState).toBe('available')
  expect(resolved).toContain('W10')
  expect(link()?.textContent).not.toContain('Unavailable')
  link()!.click()
  await expect.poll(() => looked).toContain('sess-w10')
  await expect
    .poll(() => getComputedStyle(host.querySelector('[data-screen="conversation"]')!).display)
    .not.toBe('none')
})
