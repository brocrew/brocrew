import type { WebContents } from 'electron'
import { EventEmitter, once } from 'node:events'
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { createServer, connect, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { gzipSync } from 'node:zlib'
import { chromium, type Browser, type BrowserContext, type Page, type Route } from 'playwright'
import { afterEach, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import type { PhoneAccess } from '../src/main/phone/phone-access'
import { phoneAccessSwitch } from '../src/main/phone/phone-access-switch'
import { webContentsSink } from '../src/main/runtime/ipc'
import { saveSentFileStream } from '../src/main/runtime/pasted-image'
import {
  PHONE_LINK_HEADER,
  PHONE_PRESS_HEADER,
  type PhoneCommand,
} from '../src/shared/phone-commands'
import type { RuntimeCommandResult, RuntimeEventMessage } from '../src/shared/runtime-ipc'
import { PERSONS_PARTS, type PersonsQueue } from '../src/shared/persons-published'
import type { ListingAnswer } from '../src/shared/listing-published'
import { listed, oneConversationHost, servePhoneOver } from './helpers/phone-fixtures'
import { handover, nothingElseWaits, PENDING, REQUEST } from './helpers/queue-fixtures'
import type { AgentState } from '../src/shared/agent-state-contracts'
import { deferred } from './helpers/test-timing'

const withBrowser = it.skipIf(process.env.BROCREW_TEST_PHONE !== '1')
const CARD = 'sess_fictional_away'
const approve = {
  kind: 'respondPermission',
  sessionId: CARD,
  requestId: REQUEST,
  cardOrdinal: PENDING[1]!.ordinal,
}
const ends: (() => Promise<unknown>)[] = []

afterEach(async () => {
  for (const end of ends.splice(0).reverse()) await end().catch(() => {})
})

// One fictional approval that stays waiting until the host takes it.
async function aMacWithOneApproval(beat: number) {
  const data = await mkdtemp(join(tmpdir(), 'brocrew-phone-away-'))
  ends.push(() => rm(data, { recursive: true, force: true }))
  const permission = PENDING[1]!
  if (permission.event.type !== 'permission_request') throw new Error('Expected a permission')
  let card = {
    sessionId: CARD,
    asked: permission.event,
    at: permission.at,
    ordinal: permission.ordinal,
    provider: 'claude' as const,
    profileId: 'worker',
    cwd: data,
    hasACommander: false,
  }
  const epoch = { run: 'fictional', n: 0 }
  const covered = { population: 'persons', complete: true } as const
  const approvals: string[] = []
  const host = {
    closing: false,
    providerCatalogue: () => [],
    currentEpoch: () => epoch,
    attachOpenSessions: () => [],
    respondPermission: (
      sessionId: string,
      requestId: string,
      _decision: unknown,
      _sink: unknown,
      cardOrdinal?: number,
    ) => {
      if (cardOrdinal !== card.ordinal)
        return {
          outcome: 'refused',
          reason: 'the agent is no longer waiting for an answer to this',
          stillOpen: false,
        }
      approvals.push(`${sessionId}:${requestId}`)
      return { outcome: 'taken' }
    },
    personsQueue: (): PersonsQueue => ({
      questions: { rows: [], walk: 'every-conversation-that-routed', ledgers: 1, rowsUnread: 0 },
      decisions: { rows: [], walk: 'every-conversation-that-routed', ledgers: 1, rowsUnread: 0 },
      ...nothingElseWaits(),
      pendingCards: approvals.length === 0 ? [card] : [],
      published: {
        epoch,
        seq: approvals.length + 1,
        covers: Object.fromEntries(
          PERSONS_PARTS.map((part) => [part, covered]),
        ) as PersonsQueue['published']['covers'],
      },
    }),
    listConversations: (): ListingAnswer => ({
      resumable: [],
      unresumable: [],
      published: { epoch, seq: 1, covers: { population: 'listing', complete: true } },
    }),
  }
  const access = await servePhoneOver(host, { beat })
  ends.push(() => access.stop())
  // The provider restarts and asks again under the same id, as Codex numbers requests per process.
  const askAgain = (): void => {
    card = { ...card, ordinal: card.ordinal + 1 }
    access.publish({ kind: 'change', message: { what: 'persons' } })
  }
  return { access, approvals, askAgain, origin: new URL(access.scanUrl).origin }
}

async function aBrowser(options?: Parameters<typeof chromium.launch>[0]): Promise<Browser> {
  const browser = await chromium.launch(options)
  ends.push(() => browser.close())
  return browser
}

async function pairedPhone(browser: Browser | BrowserContext, access: PhoneAccess) {
  const page = await browser.newPage()
  await page.setViewportSize({ width: 390, height: 844 })
  page.setDefaultTimeout(8_000)
  const links: string[] = []
  page.on('websocket', (socket) =>
    socket.on('framereceived', ({ payload }) => {
      const notice = JSON.parse(String(payload)) as { kind: string; id?: string }
      if (notice.kind === 'link') links.push(notice.id!)
    }),
  )
  await page.goto(access.scanUrl)
  await page.getByTitle('Computer · Connected', { exact: true }).waitFor()
  await page.getByRole('button', { name: /^Waiting on you/ }).click()
  const allow = page
    .locator('section[aria-label="Waiting on you"]')
    .locator('[data-permission-decision="allow"]')
  await allow.waitFor()
  return { page, links, allow }
}

async function holdTheApproval(page: Page): Promise<{ pressed: Promise<Route> }> {
  const held = deferred<Route>()
  await page.route('**/api/command', (route) =>
    route.request().postDataJSON().kind === 'respondPermission'
      ? held.resolve(route)
      : route.continue(),
  )
  return { pressed: held.promise }
}

// A forward proxy for the browser that can go silent: while frozen it forwards nothing and
// closes nothing, as when the Mac drops off Wi-Fi; on release everything held goes through.
// It can also swallow the next socket for good, leaving it connecting forever.
async function aFreezableProxy() {
  let frozen = false
  let swallowNextTunnel = false
  let tunnels = 0
  const held: (() => void)[] = []
  let endedTunnels = 0
  const later = (step: () => void): void => {
    if (frozen) held.push(step)
    else step()
  }
  const pipe = (from: Socket, to: Socket): void => {
    from.on('data', (chunk) => later(() => to.write(chunk)))
    from.on('close', () => later(() => to.destroy()))
    from.on('error', () => from.destroy())
  }
  const server = createServer((browser) => {
    browser.once('data', (first: Buffer) => {
      const headEnd = first.indexOf('\r\n\r\n') + 4
      const [method, target] = first.toString('latin1', 0, first.indexOf('\r\n')).split(' ')
      const tunnel = method === 'CONNECT'
      if (tunnel) tunnels += 1
      if (tunnel && swallowNextTunnel) {
        swallowNextTunnel = false
        return
      }
      const to = new URL(tunnel ? `http://${target}` : target!)
      const mac = connect(Number(to.port), to.hostname)
      if (tunnel) {
        mac.on('close', () => (endedTunnels += 1))
        later(() => browser.write('HTTP/1.1 200 Connection Established\r\n\r\n'))
        const rest = first.subarray(headEnd)
        if (rest.length > 0) later(() => mac.write(rest))
      } else {
        later(() => mac.write(first))
      }
      pipe(browser, mac)
      pipe(mac, browser)
    })
    browser.on('error', () => browser.destroy())
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const sockets = new Set<Socket>()
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  ends.push(async () => {
    for (const socket of sockets) socket.destroy()
    server.close()
  })
  const { port } = server.address() as { port: number }
  return {
    server: `http://127.0.0.1:${port}`,
    endedTunnels: () => endedTunnels,
    tunnels: () => tunnels,
    freeze: () => void (frozen = true),
    swallowNextTunnel: () => void (swallowNextTunnel = true),
    release(): void {
      frozen = false
      for (const step of held.splice(0)) step()
    },
  }
}

withBrowser(
  'a Mac that goes silent shows Disconnected, refuses the late press and is found again',
  async () => {
    const beat = 1_000
    const mac = await aMacWithOneApproval(beat)
    const proxy = await aFreezableProxy()
    const browser = await aBrowser({ proxy: { server: proxy.server, bypass: '<-loopback>' } })
    const { page, links, allow } = await pairedPhone(browser, mac.access)
    const { pressed } = await holdTheApproval(page)
    await allow.click()
    const press = await pressed
    proxy.freeze()
    const silentAt = Date.now()
    await expect.poll(proxy.endedTunnels, { timeout: 3 * beat }).toBe(1)
    expect(await page.getByTitle('Computer · Connected', { exact: true }).isVisible()).toBe(true)
    await page.getByTitle('Computer · Disconnected', { exact: true }).waitFor({ timeout: 4 * beat })
    expect(Date.now() - silentAt).toBeLessThan(3 * beat + 1_000)
    proxy.release()
    await page.getByTitle('Computer · Connected', { exact: true }).waitFor()
    expect(links).toHaveLength(2)
    await page.getByText('answer not sent. Send it again.').waitFor()
    await allow.waitFor()
    const late = page.waitForResponse(
      (reply) => reply.request().postDataJSON()?.kind === 'respondPermission',
    )
    await press.continue()
    expect((await late).status()).toBe(410)
    expect(mac.approvals).toEqual([])
    await allow.waitFor()
  },
  30_000,
)

withBrowser(
  'sleep ends the links at once, refuses new ones until wake, and the phone comes back by itself',
  async () => {
    const mac = await aMacWithOneApproval(60_000)
    const browser = await aBrowser()
    const { page, links, allow } = await pairedPhone(browser, mac.access)
    let attempts = 0
    page.on('websocket', () => (attempts += 1))
    const endedAt = Date.now()
    mac.access.endLinks()
    await page.getByTitle('Computer · Disconnected', { exact: true }).waitFor({ timeout: 1_000 })
    expect(Date.now() - endedAt).toBeLessThan(1_000)
    const stale = await page.request.post(`${mac.origin}/api/command`, {
      headers: { Origin: mac.origin, [PHONE_LINK_HEADER]: links[0]! },
      data: { ...approve, decision: { outcome: 'allow' } },
    })
    expect(stale.status()).toBe(410)
    await expect.poll(() => attempts, { timeout: 5_000 }).toBeGreaterThanOrEqual(3)
    expect(links).toHaveLength(1)
    expect(await page.getByTitle('Computer · Disconnected', { exact: true }).isVisible()).toBe(true)
    expect(mac.approvals).toEqual([])
    mac.access.wake()
    await page.getByTitle('Computer · Connected', { exact: true }).waitFor()
    expect(links).toHaveLength(2)
    await allow.waitFor()
    expect(mac.approvals).toEqual([])
  },
  30_000,
)

withBrowser(
  'a reconnect that never opens is given up within the silence limit and the next one connects',
  async () => {
    const beat = 1_000
    const mac = await aMacWithOneApproval(beat)
    const proxy = await aFreezableProxy()
    const browser = await aBrowser({ proxy: { server: proxy.server, bypass: '<-loopback>' } })
    const { page, links, allow } = await pairedPhone(browser, mac.access)
    const before = proxy.tunnels()
    proxy.swallowNextTunnel()
    mac.access.endLinks()
    mac.access.wake()
    await page.getByTitle('Computer · Disconnected', { exact: true }).waitFor({ timeout: 1_000 })
    await expect.poll(proxy.tunnels).toBe(before + 1)
    const stalledAt = Date.now()
    await page
      .getByTitle('Computer · Connected', { exact: true })
      .waitFor({ timeout: 3 * beat + 3_000 })
    expect(Date.now() - stalledAt).toBeGreaterThanOrEqual(3 * beat - 200)
    expect(proxy.tunnels()).toBe(before + 2)
    expect(links).toHaveLength(2)
    await allow.waitFor()
  },
  30_000,
)

withBrowser(
  'a phone that is back links at once, whatever attempt still hangs from before',
  async () => {
    // With this beat a hanging attempt is given up only after three minutes.
    const mac = await aMacWithOneApproval(60_000)
    const proxy = await aFreezableProxy()
    const browser = await aBrowser({ proxy: { server: proxy.server, bypass: '<-loopback>' } })
    const context = await browser.newContext()
    // In which order the page begins and ends its attempts.
    await context.addInitScript(`{
      window.attempts = []
      window.WebSocket = class extends window.WebSocket {
        constructor(url) {
          super(url)
          window.attempts.push('begins')
          this.addEventListener('close', () => window.attempts.push('ended'))
        }
      }
    }`)
    const { page, links, allow } = await pairedPhone(context, mac.access)
    const before = proxy.tunnels()
    proxy.swallowNextTunnel()
    mac.access.endLinks()
    mac.access.wake()
    await expect.poll(proxy.tunnels).toBe(before + 1)
    await page.getByTitle('Computer · Disconnected', { exact: true }).waitFor()
    // Looked at and online again in the same moment, as when a phone comes back.
    await page.evaluate(`{
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('online'))
    }`)
    await page.getByTitle('Computer · Connected', { exact: true }).waitFor({ timeout: 2_000 })
    expect(proxy.tunnels()).toBe(before + 2)
    expect(links).toHaveLength(2)
    // A second attempt beside the first would wait for it.
    expect(await page.evaluate('window.attempts')).toEqual([
      'begins',
      'ended',
      'begins',
      'ended',
      'begins',
    ])
    await allow.waitFor()
  },
  30_000,
)

withBrowser(
  'a phone whose first link is lost while the computer falls asleep links once that is awake',
  async () => {
    const mac = await aMacWithOneApproval(60_000)
    const browser = await aBrowser()
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    mac.access.endLinks()
    await page.goto(mac.access.scanUrl)
    await page.getByText('Not connected. Trying again…').waitFor()
    let attempts = 0
    page.on('websocket', () => (attempts += 1))
    await expect.poll(() => attempts, { timeout: 5_000 }).toBeGreaterThanOrEqual(1)
    expect(await page.getByText('scan the QR code again').count()).toBe(0)
    mac.access.wake()
    await page
      .getByTitle('Computer · Connected', { exact: true })
      .waitFor({ state: 'attached', timeout: 8_000 })
  },
  30_000,
)

withBrowser(
  'a press held across a restart is refused and the card asked again stays waiting',
  async () => {
    const mac = await aMacWithOneApproval(60_000)
    const browser = await aBrowser()
    const { page, allow } = await pairedPhone(browser, mac.access)
    const { pressed } = await holdTheApproval(page)
    await allow.click()
    const press = await pressed
    mac.askAgain()
    const late = page.waitForResponse(
      (reply) => reply.request().postDataJSON()?.kind === 'respondPermission',
    )
    await press.continue()
    expect(await (await late).json()).toEqual({
      value: {
        outcome: 'refused',
        reason: 'the agent is no longer waiting for an answer to this',
        stillOpen: false,
      },
    })
    expect(mac.approvals).toEqual([])
    await allow.waitFor()
    const waiting = page.locator('section[aria-label="Waiting on you"]')
    expect(await waiting.getByText('no longer waiting').count()).toBe(0)
    await page.unroute('**/api/command')
    await allow.click()
    await expect.poll(() => mac.approvals).toEqual([`${CARD}:${REQUEST}`])
  },
  30_000,
)

it('runs a command only while the link it names is open', async () => {
  const mac = await aMacWithOneApproval(60_000)
  const pair = await fetch(`${mac.origin}/api/pair`, {
    method: 'POST',
    headers: { Origin: mac.origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ scan: new URL(mac.access.scanUrl).hash.slice(1) }),
  })
  expect(pair.status).toBe(204)
  const cookie = pair.headers.getSetCookie()[0]!.split(';')[0]!
  const socket = new WebSocket(`${mac.origin.replace('http:', 'ws:')}/events`, {
    headers: { Origin: mac.origin, Cookie: cookie },
  })
  ends.push(async () => socket.terminate())
  const [first] = (await once(socket, 'message', { signal: AbortSignal.timeout(5_000) })) as [
    Buffer,
  ]
  const link = JSON.parse(String(first)) as { kind: string; id: string }
  expect(link.kind).toBe('link')
  const send = (named: string | undefined) =>
    fetch(`${mac.origin}/api/command`, {
      method: 'POST',
      headers: {
        Origin: mac.origin,
        Cookie: cookie,
        'Content-Type': 'application/json',
        ...(named === undefined ? {} : { [PHONE_LINK_HEADER]: named }),
      },
      body: JSON.stringify({ ...approve, decision: { outcome: 'allow' } }),
    })
  expect((await send(undefined)).status).toBe(410)
  expect((await send('a-link-that-never-was')).status).toBe(410)
  expect(mac.approvals).toEqual([])
  socket.close()
  await once(socket, 'close')
  expect((await send(link.id)).status).toBe(410)
  expect(mac.approvals).toEqual([])
  const again = new WebSocket(`${mac.origin.replace('http:', 'ws:')}/events`, {
    headers: { Origin: mac.origin, Cookie: cookie },
  })
  ends.push(async () => again.terminate())
  const [next] = (await once(again, 'message', { signal: AbortSignal.timeout(5_000) })) as [Buffer]
  expect((await send((JSON.parse(String(next)) as { id: string }).id)).status).toBe(200)
  expect(mac.approvals).toEqual([`${CARD}:${REQUEST}`])
})

async function scanned(origin: string, scan: string): Promise<{ status: number; cookie: string }> {
  const pair = await fetch(`${origin}/api/pair`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ scan }),
  })
  return { status: pair.status, cookie: pair.headers.getSetCookie()[0]?.split(';')[0] ?? '' }
}

async function linked(origin: string, cookie: string) {
  const socket = new WebSocket(`${origin.replace('http:', 'ws:')}/events`, {
    headers: { Origin: origin, Cookie: cookie },
  })
  ends.push(async () => socket.terminate())
  const notices: { kind: string; id?: string; message?: unknown }[] = []
  socket.on('message', (data) => notices.push(JSON.parse(String(data))))
  await expect.poll(() => notices[0]?.kind).toBe('link')
  return { socket, notices, id: notices[0]!.id! }
}

it('reads the same batch of conversation identities on the phone and the Mac', async () => {
  const identities = [
    { conversation: CARD, address: 'W1', title: 'The name I gave it', author: { kind: 'person' } },
  ] satisfies RuntimeCommandResult<'readConversationIdentities'>
  const readConversationIdentities = vi.fn(() => identities)
  const access = await servePhoneOver({
    closing: false,
    readConversationIdentities,
  })
  ends.push(() => access.stop())
  const scan = new URL(access.scanUrl)
  const pair = await scanned(scan.origin, scan.hash.slice(1))
  expect(pair.status).toBe(204)
  const { id } = await linked(scan.origin, pair.cookie)
  const batch = {
    kind: 'readConversationIdentities',
    sessionIds: ['sess_missing', CARD],
  } satisfies PhoneCommand
  const response = await fetch(new URL('/api/command', scan), {
    method: 'POST',
    headers: {
      Origin: scan.origin,
      Cookie: pair.cookie,
      'Content-Type': 'application/json',
      [PHONE_LINK_HEADER]: id,
    },
    body: JSON.stringify(batch),
  })
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ value: identities })
  expect(readConversationIdentities).toHaveBeenCalledExactlyOnceWith(batch)
})

const queueRead = (origin: string, cookie: string, link: string) =>
  fetch(`${origin}/api/command`, {
    method: 'POST',
    headers: {
      Origin: origin,
      Cookie: cookie,
      'Content-Type': 'application/json',
      [PHONE_LINK_HEADER]: link,
    },
    body: JSON.stringify({ kind: 'personsQueue' }),
  })

it('takes a press once, and a late one not at all once the phone has asked about it', async () => {
  const send = vi.fn(async () => {})
  const access = await servePhoneOver({ closing: false, send })
  ends.push(() => access.stop())
  const scan = new URL(access.scanUrl)
  const { cookie } = await scanned(scan.origin, scan.hash.slice(1))
  const post = (path: string, link: string, press: string) =>
    fetch(`${scan.origin}${path}`, {
      method: 'POST',
      headers: {
        Origin: scan.origin,
        Cookie: cookie,
        'Content-Type': 'application/json',
        [PHONE_LINK_HEADER]: link,
        [PHONE_PRESS_HEADER]: press,
      },
      body: JSON.stringify({ kind: 'send', sessionId: CARD, text: 'Water the fictional garden.' }),
    })
  const before = await linked(scan.origin, cookie)
  const taken = `${before.id}/1`
  expect((await post('/api/command', before.id, taken)).status).toBe(200)
  expect((await post('/api/command', before.id, taken)).status).toBe(200)
  expect(send).toHaveBeenCalledTimes(1)

  // The phone links again while its old link still looks open here, as after a lost Wi-Fi.
  const after = await linked(scan.origin, cookie)
  expect(await (await post('/api/press', after.id, taken)).json()).toEqual({})
  const never = `${before.id}/2`
  expect(await (await post('/api/press', after.id, never)).json()).toEqual({ lost: true })
  expect((await post('/api/command', before.id, never)).status).toBe(410)
  expect(send).toHaveBeenCalledTimes(1)
  expect((await post('/api/command', after.id, `${after.id}/3`)).status).toBe(200)
  expect(send).toHaveBeenCalledTimes(2)
})

it('one QR pairs two phones in turn until Stop, and after Stop it works for neither', async () => {
  const mac = await aMacWithOneApproval(60_000)
  const scan = new URL(mac.access.scanUrl).hash.slice(1)

  const first = await scanned(mac.origin, scan)
  const second = await scanned(mac.origin, scan)
  expect([first.status, second.status]).toEqual([204, 204])
  expect(second.cookie).not.toBe(first.cookie)
  for (const phone of [first, second]) {
    const link = await linked(mac.origin, phone.cookie)
    expect((await queueRead(mac.origin, phone.cookie, link.id)).status).toBe(200)
  }

  await mac.access.stop()
  await expect(scanned(mac.origin, scan)).rejects.toThrow()
  await expect(queueRead(mac.origin, first.cookie, 'any')).rejects.toThrow()

  // Turned on again: a new QR, and neither the old code nor either old pairing is let in.
  const again = await aMacWithOneApproval(60_000)
  expect((await scanned(again.origin, scan)).status).toBe(403)
  for (const phone of [first, second]) {
    const refused = await fetch(`${again.origin}/api/command`, {
      method: 'POST',
      headers: { Origin: again.origin, Cookie: phone.cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'personsQueue' }),
    })
    expect(refused.status).toBe(401)
  }
})

class AppWindow extends EventEmitter {
  private static next = 1
  readonly id = AppWindow.next++
  destroyed = false
  readonly shown: unknown[] = []
  isDestroyed(): boolean {
    return this.destroyed
  }
  send(_channel: string, message: unknown): void {
    if (this.destroyed) throw new Error('Object has been destroyed')
    this.shown.push(message)
  }
  close(): void {
    this.destroyed = true
    this.emit('destroyed')
  }
}

it('closing the window phone access was turned on from leaves the phone linked and fed live', async () => {
  const mac = await aMacWithOneApproval(60_000)
  const phone = phoneAccessSwitch<AppWindow>({ failed() {}, changed() {} })
  const window = new AppWindow()
  await phone.start(window, async () => mac.access)
  // As main builds a window's sink: the window, and the phone speaking as it.
  const windowSink = webContentsSink(
    window as unknown as WebContents,
    undefined,
    phone.mirror(window),
  )
  const paired = await scanned(mac.origin, new URL(mac.access.scanUrl).hash.slice(1))
  const link = await linked(mac.origin, paired.cookie)
  const event = (text: string) =>
    ({
      sessionId: CARD,
      ordinal: 1,
      at: 1,
      event: { type: 'assistant_message', text },
    }) as RuntimeEventMessage
  const heard = () =>
    link.notices
      .filter((notice) => notice.kind === 'event')
      .map((notice) => (notice.message as RuntimeEventMessage).event)

  windowSink.send(event('Before the window closed'))
  const letGo = vi.fn()
  window.close()
  expect(phone.keepAfterClose(window, letGo)).toBe(true)
  expect(windowSink.alive).toBe(true)
  windowSink.send(event('After the window closed'))

  await expect.poll(heard).toEqual([
    { type: 'assistant_message', text: 'Before the window closed' },
    { type: 'assistant_message', text: 'After the window closed' },
  ])
  expect(window.shown).toHaveLength(1)
  expect(link.socket.readyState).toBe(WebSocket.OPEN)
  expect((await queueRead(mac.origin, paired.cookie, link.id)).status).toBe(200)
  expect(phone.state().on).toBe(true)
  expect(letGo).not.toHaveBeenCalled()

  phone.stop()
  expect(letGo).toHaveBeenCalledTimes(1)
  expect(windowSink.alive).toBe(false)
})

it("hands a file past the paste size to the shared save, which answers it as the window's", async () => {
  const handed: number[] = []
  const access = await servePhoneOver(
    {},
    {
      handFile: async (file) => {
        let size = 0
        for await (const chunk of file.bytes) size += chunk.length
        handed.push(size)
        return [{ refusal: 'The shared save answered.' }]
      },
    },
  )
  ends.push(() => access.stop())
  const origin = new URL(access.scanUrl).origin
  const pair = await fetch(`${origin}/api/pair`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ scan: new URL(access.scanUrl).hash.slice(1) }),
  })
  const cookie = pair.headers.getSetCookie()[0]!.split(';')[0]!
  const size = 33 * 1024 * 1024
  const upload = await fetch(`${origin}/api/attachment?name=fictional.bin`, {
    method: 'POST',
    headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/octet-stream' },
    body: new Uint8Array(size),
  })
  expect(upload.status).toBe(200)
  expect(await upload.json()).toEqual([{ refusal: 'The shared save answered.' }])
  expect(handed).toEqual([size])
})

it('saves a large phone attachment without retaining its body in Buffer memory', async () => {
  const MiB = 1024 * 1024
  const root = await mkdtemp(join(tmpdir(), 'brocrew-phone-upload-'))
  ends.push(() => rm(root, { recursive: true, force: true }))
  // Measure retained buffers in this test worker, independently of when V8 chooses to collect.
  setFlagsFromString('--expose_gc')
  let collect: () => void
  try {
    collect = runInNewContext('gc') as () => void
  } finally {
    setFlagsFromString('--no-expose_gc')
  }
  const memory = () => {
    collect()
    return process.memoryUsage().arrayBuffers
  }
  let peak = 0
  const sample = () => (peak = Math.max(peak, memory()))
  const sampleEvery = 4 * MiB
  async function* sampleAsSaved(bytes: AsyncIterable<Uint8Array>) {
    let consumed = 0
    let nextSample = sampleEvery
    for await (const part of bytes) {
      yield part
      consumed += part.length
      // A slow upload must not cause more full collections in this same worker.
      if (consumed >= nextSample) {
        sample()
        nextSample += sampleEvery
      }
    }
  }
  const access = await servePhoneOver(
    {},
    {
      handFile: async (file, cwd) => {
        sample()
        return [await saveSentFileStream(root, { ...file, bytes: sampleAsSaved(file.bytes) }, cwd)]
      },
    },
  )
  ends.push(() => access.stop())
  const origin = new URL(access.scanUrl).origin
  const paired = await scanned(origin, new URL(access.scanUrl).hash.slice(1))
  expect(paired.status).toBe(204)
  const size = 33 * MiB
  const chunk = new Uint8Array(64 * 1024).fill(17)
  let remaining = size
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(chunk)
      remaining -= chunk.length
      if (remaining === 0) controller.close()
    },
  })
  const start = sample()
  const options = {
    method: 'POST',
    headers: {
      Origin: origin,
      Cookie: paired.cookie,
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(size),
    },
    body,
    duplex: 'half' as const,
    signal: AbortSignal.timeout(10_000),
  }
  const upload = await fetch(`${origin}/api/attachment?name=fictional.bin`, options)
  expect(upload.status).toBe(200)
  const [{ handed }] = (await upload.json()) as [{ handed: { path: string } }]
  expect((await stat(handed.path)).size).toBe(size)
  console.info(`Phone attachment additional Buffer memory: ${sample() - start} bytes`)
  expect(peak - start, 'peak additional Buffer bytes for the 33 MiB upload').toBeLessThan(16 * MiB)
})

it('saves compressed attachment bytes and leaves no partial file after a decoding error', async () => {
  const root = await mkdtemp(join(tmpdir(), 'brocrew-phone-upload-'))
  ends.push(() => rm(root, { recursive: true, force: true }))
  const access = await servePhoneOver(
    {},
    { handFile: async (file, cwd) => [await saveSentFileStream(root, file, cwd)] },
  )
  ends.push(() => access.stop())
  const origin = new URL(access.scanUrl).origin
  const paired = await scanned(origin, new URL(access.scanUrl).hash.slice(1))
  const send = (body: Uint8Array<ArrayBuffer>) =>
    fetch(`${origin}/api/attachment?name=plan.txt`, {
      method: 'POST',
      headers: {
        Origin: origin,
        Cookie: paired.cookie,
        'Content-Type': 'application/octet-stream',
        'Content-Encoding': 'gzip',
      },
      body,
    })
  const compressed = new Uint8Array(gzipSync('fictional plan'))
  const saved = await send(compressed)
  expect(saved.status).toBe(200)
  const [{ handed }] = (await saved.json()) as [{ handed: { path: string } }]
  expect(await readFile(handed.path, 'utf8')).toBe('fictional plan')
  const complete = await readdir(root)

  const refused = await send(compressed.subarray(0, compressed.length - 4))

  expect(refused.status).toBe(400)
  expect(await readdir(root)).toEqual(complete)
  expect(await readFile(handed.path, 'utf8')).toBe('fictional plan')
})

withBrowser(
  'the phone keeps a working turn that needs a person',
  async () => {
    const opened = handover([])
    const base = oneConversationHost(opened, 'fictional-running-reading')
    let seq = 1
    let asking: AgentState = { is: 'needs-you', working: true }
    const rows = () => [
      { ...listed(opened, opened.cwd), sessionId: 'asking-turn', state: asking },
      { ...listed(opened, opened.cwd), sessionId: 'plain-turn', state: { is: 'active' } as const },
      {
        ...listed(opened, opened.cwd),
        sessionId: 'permission-card',
        state: { is: 'needs-you' } as const,
      },
      {
        ...listed(opened, opened.cwd),
        sessionId: 'background-job',
        state: { is: 'in-the-background', what: 'watch the oven' } as const,
      },
    ]
    const access = await servePhoneOver({
      ...base,
      listConversations: () => ({
        ...base.listConversations(),
        resumable: rows(),
        published: { ...base.listConversations().published, seq },
      }),
      processMemory: () => ({
        conversations: rows().map(({ sessionId }) => ({ conversation: sessionId, bytes: 1024 })),
      }),
    })
    ends.push(() => access.stop())
    const phone = await (await aBrowser()).newPage({ viewport: { width: 390, height: 844 } })
    phone.setDefaultTimeout(8_000)
    await phone.goto(access.scanUrl)
    await phone.getByTitle('Computer · Connected', { exact: true }).waitFor()
    // The turn that needs a person still works, beside the plain one; all four agents are open.
    await phone.getByRole('button', { name: '2 working', exact: true }).click()
    const status = phone.getByRole('region', { name: 'Status', exact: true })
    expect(await status.locator('[data-cy^="usage-row-"]').count()).toBe(4)

    asking = { is: 'needs-you' }
    seq++
    access.publish({ kind: 'change', message: { what: 'conversations' } })
    await phone.getByRole('button', { name: '1 working', exact: true }).waitFor()
    expect(await status.locator('[data-cy^="usage-row-"]').count()).toBe(4)
  },
  30_000,
)
