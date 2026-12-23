import { afterEach, expect, it, vi } from 'vitest'
import PhoneBrowser from '../../src/renderer/src/phone/PhoneBrowser.vue'
import { renderChatMarkdown } from '../../src/renderer/src/lib/markdown'
import { aPhoneWhoseMacAlsoAnswers, linked } from './phone-fake-mac'
import { META, mount, unmountAll } from './harness'

/** The Mac's hand-over of a conversation with nothing in it yet. */
const handedOver = (sessionId: string) => ({
  ...META,
  sessionId,
  handover: 'recorded',
  history: { entries: [], from: 0, hasOlder: false, turnAligned: true },
})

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
      return Promise.resolve(Response.json({ value: handedOver(String(body.sessionId)) }))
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

async function phoneWithMessage(
  answer: (body: { kind: string } & Record<string, unknown>) => Promise<Response> | undefined,
  text = 'Ask W10 about it.',
): Promise<{ host: HTMLElement; link: () => HTMLButtonElement | null }> {
  localStorage.clear()
  const mac = aPhoneWhoseMacAlsoAnswers(answer)
  const { host } = mount(PhoneBrowser, {}, { width: 390, height: 844 })
  await expect.poll(() => host.querySelector('nav button:last-child')).not.toBeNull()
  await linked(mac)
  const message = document.createElement('div')
  message.innerHTML = renderChatMarkdown(text)
  host.querySelector('[data-screen="waiting"]')!.append(message)
  return {
    host,
    link: () => message.querySelector<HTMLButtonElement>('button[data-brocrew-target]'),
  }
}

it('a link with a title and a label in the place of its id goes to the Mac as written and opens', async () => {
  const resolved: string[] = []
  const { host, link } = await phoneWithMessage((body) => {
    if (body.kind === 'resolveLink') {
      resolved.push(String(body.target))
      const value = {
        state: 'available',
        kind: 'piece',
        title: 'Plan the March trip',
        status: 'idle',
        opens: { sessionId: 'sess-w10' },
      }
      return Promise.resolve(Response.json({ value }))
    }
    if (body.kind === 'look')
      return Promise.resolve(Response.json({ value: handedOver(String(body.sessionId)) }))
    return undefined
  }, '[W10 · Plan the March trip](brocrew://conversation/W10)')
  await expect.poll(() => link()?.dataset.linkState).toBe('available')
  expect(resolved).toContain('brocrew://conversation/W10')
  expect(link()?.textContent).not.toContain('Unavailable')
  link()!.click()
  await expect
    .poll(() => getComputedStyle(host.querySelector('[data-screen="conversation"]')!).display)
    .not.toBe('none')
})

it('a number that nothing holds is plain text on the phone, as typed', async () => {
  const { host, link } = await phoneWithMessage((body) =>
    body.kind === 'resolveLink'
      ? Promise.resolve(
          Response.json({
            value: { state: 'none', kind: 'piece', title: null, status: null, opens: null },
          }),
        )
      : undefined,
  )
  await expect.poll(() => link()).toBeNull()
  expect(host.textContent).toContain('Ask W10 about it.')
  expect(host.textContent).not.toContain('Unavailable')
})

it('a link to a place the phone cannot open, such as an agent, shows as unavailable', async () => {
  const { link } = await phoneWithMessage((body) =>
    body.kind === 'resolveLink'
      ? Promise.resolve(
          Response.json({
            value: {
              state: 'available',
              kind: 'agent',
              title: 'Designer',
              status: null,
              opens: { identityId: 'designer' },
            },
          }),
        )
      : undefined,
  )
  await expect.poll(() => link()?.dataset.linkState).toBe('unavailable')
  expect(link()?.textContent).toContain('Unavailable')
})

it('a link whose conversation the Mac will not hand over is not reported as opened', async () => {
  const { host, link } = await phoneWithMessage((body) => {
    if (body.kind === 'resolveLink') {
      const value = {
        state: 'available',
        kind: 'conversation',
        title: 'Plan the March trip',
        status: 'idle',
        opens: { sessionId: 'sess-w10' },
      }
      return Promise.resolve(Response.json({ value }))
    }
    if (body.kind === 'look')
      return Promise.resolve(Response.json({ error: 'Not handed over.' }, { status: 409 }))
    return undefined
  })
  await expect.poll(() => link()?.dataset.linkState).toBe('available')
  link()!.click()
  await expect
    .poll(() => host.querySelector('[data-cy="message-link-failure"]')?.textContent)
    .toContain("Couldn't open this link.")
})

it('a link that fails from an open transcript keeps the transcript and says so', async () => {
  const conversation = (sessionId: string) => ({
    value: {
      state: 'available',
      kind: 'conversation',
      title: null,
      status: 'idle',
      opens: { sessionId },
    },
  })
  const { host, link } = await phoneWithMessage((body) => {
    if (body.kind === 'resolveLink')
      return Promise.resolve(
        Response.json(conversation(body.target === 'W5' ? 'sess-open' : 'sess-w10')),
      )
    if (body.kind === 'look' && body.sessionId === 'sess-open') {
      const handed = {
        ...META,
        sessionId: 'sess-open',
        handover: 'recorded',
        history: {
          entries: [
            {
              ordinal: 1,
              at: Date.now(),
              event: { type: 'assistant_message', text: 'Ask W10 about it.' },
            },
          ],
          from: 1,
          hasOlder: false,
          turnAligned: true,
        },
      }
      return Promise.resolve(Response.json({ value: handed }))
    }
    if (body.kind === 'look')
      return Promise.resolve(Response.json({ error: 'Not handed over.' }, { status: 409 }))
    return undefined
  })
  // Open a conversation from a link first, so the failing link sits in its transcript.
  link()!.setAttribute('data-brocrew-target', 'W5')
  const pane = () => host.querySelector<HTMLElement>('[data-screen="conversation"]')
  const inTranscript = () =>
    pane()?.querySelector<HTMLButtonElement>('button[data-brocrew-target="W10"]') ?? null
  await expect.poll(() => link()?.dataset.linkState).toBe('available')
  link()!.click()
  await expect.poll(() => inTranscript()?.dataset.linkState).toBe('available')
  const button = inTranscript()!
  button.click()
  await expect
    .poll(() => host.querySelector('[data-cy="message-link-failure"]')?.textContent)
    .toContain("Couldn't open this link.")
  expect(button.isConnected).toBe(true)
  expect(pane()?.textContent).toContain('Ask W10 about it.')
})

it('a slow link opens nothing once the person has moved elsewhere', async () => {
  const mac: { handOver?: (response: Response) => void } = {}
  const { host, link } = await phoneWithMessage((body) => {
    if (body.kind === 'resolveLink') {
      const value = {
        state: 'available',
        kind: 'conversation',
        title: null,
        status: 'idle',
        opens: { sessionId: 'sess-w10' },
      }
      return Promise.resolve(Response.json({ value }))
    }
    if (body.kind === 'look')
      return new Promise<Response>((done) => {
        mac.handOver = done
      })
    return undefined
  })
  await expect.poll(() => link()?.dataset.linkState).toBe('available')
  link()!.click()
  // The Mac has been asked to hand the conversation over; the person moves on before it answers.
  await expect.poll(() => mac.handOver).toBeDefined()
  ;[...host.querySelectorAll<HTMLElement>('nav button')]
    .find((tab) => tab.textContent?.includes('Conversations'))!
    .click()
  const shown = (screen: string) =>
    getComputedStyle(host.querySelector(`[data-screen="${screen}"]`)!).display !== 'none'
  await expect.poll(() => shown('conversations')).toBe(true)
  mac.handOver!(Response.json({ value: handedOver('sess-w10') }))
  await new Promise((done) => setTimeout(done, 50))
  expect(shown('conversations')).toBe(true)
  expect(shown('conversation')).toBe(false)
})

it('a link answering after the person moved elsewhere claims and opens nothing', async () => {
  const value = {
    state: 'available',
    kind: 'conversation',
    title: null,
    status: 'idle',
    opens: { sessionId: 'sess-w10' },
  }
  const mac: { holding: boolean; answer?: (response: Response) => void } = { holding: false }
  const looked: string[] = []
  const { host, link } = await phoneWithMessage((body) => {
    if (body.kind === 'resolveLink')
      return mac.holding
        ? new Promise<Response>((done) => {
            mac.answer = done
          })
        : Promise.resolve(Response.json({ value }))
    if (body.kind === 'look') {
      looked.push(String(body.sessionId))
      return Promise.resolve(Response.json({ value: handedOver(String(body.sessionId)) }))
    }
    return undefined
  })
  await expect.poll(() => link()?.dataset.linkState).toBe('available')
  mac.holding = true
  link()!.click()
  // The press is reading the link; the person moves on before the Mac answers.
  await expect.poll(() => mac.answer).toBeDefined()
  ;[...host.querySelectorAll<HTMLElement>('nav button')]
    .find((tab) => tab.textContent?.includes('Conversations'))!
    .click()
  const shown = (screen: string) =>
    getComputedStyle(host.querySelector(`[data-screen="${screen}"]`)!).display !== 'none'
  await expect.poll(() => shown('conversations')).toBe(true)
  mac.answer!(Response.json({ value }))
  await expect.poll(() => link()?.hasAttribute('aria-busy')).toBe(false)
  await new Promise((done) => setTimeout(done, 50))
  expect(shown('conversations')).toBe(true)
  expect(shown('conversation')).toBe(false)
  // Asking the Mac for the conversation would claim it for the phone.
  expect(looked).toEqual([])
})
