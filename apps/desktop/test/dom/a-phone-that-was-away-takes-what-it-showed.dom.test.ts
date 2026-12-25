import { afterEach, expect, it, vi } from 'vitest'
import PhoneBrowser from '../../src/renderer/src/phone/PhoneBrowser.vue'
import { renderChatMarkdown } from '../../src/renderer/src/lib/markdown'
import { aPhoneWhoseMacAlsoAnswers, linked } from './phone-fake-mac'
import { META, mount, unmountAll } from './harness'

afterEach(() => {
  unmountAll()
  vi.unstubAllGlobals()
})

/** `liveFrom` is set only when nothing ran the conversation as the Mac handed its page over. */
it.each([
  { name: 'nothing ran is taken when the phone is back', liveFrom: 0, claim: true },
  { name: 'ran with no window is only read again', liveFrom: undefined, claim: false },
])('a conversation on the phone that $name', async ({ liveFrom, claim }) => {
  localStorage.clear()
  const claims: unknown[] = []
  const mac = aPhoneWhoseMacAlsoAnswers((body) => {
    if (body.kind === 'resolveLink') {
      const opens = { sessionId: 'sess-w10' }
      const value = { state: 'available', kind: 'conversation', title: 'A plan', status: 'idle' }
      return Promise.resolve(Response.json({ value: { ...value, opens } }))
    }
    if (body.kind !== 'look') return undefined
    claims.push(body.claim)
    const history = { entries: [], from: 0, hasOlder: false, turnAligned: true }
    const value = { ...META, sessionId: 'sess-w10', handover: 'recorded', history, liveFrom }
    return Promise.resolve(Response.json({ value }))
  })
  const { host } = mount(PhoneBrowser, {}, { width: 390, height: 844 })
  await expect.poll(() => host.querySelector('nav button:last-child')).not.toBeNull()
  await linked(mac)
  const message = document.createElement('div')
  message.innerHTML = renderChatMarkdown('Ask W10 about it.')
  host.querySelector('[data-screen="waiting"]')!.append(message)
  const link = () => message.querySelector<HTMLButtonElement>('button[data-brocrew-target]')
  await expect.poll(() => link()?.dataset.linkState).toBe('available')
  link()!.click()
  await expect.poll(() => claims).toEqual([true])

  mac.relink()
  await expect.poll(() => claims.length, { timeout: 5000 }).toBe(2)
  expect(claims[1]).toBe(claim)
})
