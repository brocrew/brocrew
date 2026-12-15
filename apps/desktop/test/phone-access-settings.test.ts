import { EventEmitter, once } from 'node:events'
import { createServer, type AddressInfo } from 'node:net'
import { describe, expect, it, vi } from 'vitest'
import { PHONE_ACCESS_CHANNELS, type PhoneAccessState } from '../src/shared/phone-access-setting'
import { isPhoneEventUpgrade, type PhoneAccess } from '../src/main/phone/phone-access'
import { phoneAccessSwitch } from '../src/main/phone/phone-access-switch'
import { registerPhoneAccessIpc } from '../src/main/phone/phone-access-ipc'
import { servePhoneOver } from './helpers/phone-fixtures'

vi.mock('electron', () => ({ ipcRenderer: { invoke: vi.fn(), on: vi.fn(), off: vi.fn() } }))

const QR = 'data:image/png;base64,RklDVElPTkFM'
const LINK = 'http://192.0.2.1:1/#fictional'

class Owner extends EventEmitter {
  destroyed = false
  readonly sent: string[] = []
  isDestroyed(): boolean {
    return this.destroyed
  }
  send(channel: string): void {
    this.sent.push(channel)
  }
  close(): void {
    this.destroyed = true
    this.emit('destroyed')
  }
}

function fakeAccess(): PhoneAccess {
  return {
    scanUrl: LINK,
    qr: QR,
    publish: vi.fn(),
    endLinks: vi.fn(),
    wake: vi.fn(),
    stop: vi.fn(async () => {}),
  }
}

function wired(
  serve: (owner: Owner) => Promise<PhoneAccess | undefined> = async () => fakeAccess(),
) {
  const changed: PhoneAccessState[] = []
  const served = vi.fn(serve)
  const failed = vi.fn()
  const phone = phoneAccessSwitch<Owner>({
    failed,
    changed: (state) => changed.push(state),
  })
  const start = vi.spyOn(phone, 'start')
  const handlers = new Map<string, (event: { sender: Owner }) => unknown>()
  // As main wires it: the card's start and the menu's show both go through this one start.
  const menu = registerPhoneAccessIpc<Owner>(
    { handle: (channel, listener) => void handlers.set(channel, listener) },
    {
      start: (owner) => phone.start(owner, () => served(owner)),
      stop: phone.stop,
      state: phone.state,
    },
  )
  const card = (channel: keyof typeof PHONE_ACCESS_CHANNELS, sender: Owner) =>
    handlers.get(PHONE_ACCESS_CHANNELS[channel])!({ sender }) as Promise<PhoneAccessState>
  return { phone, start, served, failed, changed, menu, card }
}

describe('phone access from Settings and the View menu', () => {
  it('the menu and the card start the same access; the menu also opens Settings', async () => {
    const owner = new Owner()
    const { start, served, menu, card, changed } = wired()

    expect(await menu.show(owner)).toEqual({ on: true, qr: QR, link: LINK })
    expect(owner.sent).toEqual([PHONE_ACCESS_CHANNELS.show])
    expect(await card('start', owner)).toEqual({ on: true, qr: QR, link: LINK })
    expect(await card('read', owner)).toEqual({ on: true, qr: QR, link: LINK })

    expect(start.mock.calls.map(([who]) => who)).toEqual([owner, owner])
    expect(served).toHaveBeenCalledTimes(1)
    expect(changed).toEqual([{ on: true, qr: QR, link: LINK }])
  })

  it("the card's Stop ends access and tells every Settings", async () => {
    const owner = new Owner()
    const access = fakeAccess()
    const { card, changed } = wired(async () => access)

    await card('start', owner)
    expect(await card('stop', owner)).toEqual({ on: false })

    expect(access.stop).toHaveBeenCalledTimes(1)
    expect(changed).toEqual([{ on: true, qr: QR, link: LINK }, { on: false }])
    expect(owner.listenerCount('destroyed')).toBe(0)
  })

  it('closing the window access was turned on from leaves it on until Stop', async () => {
    const owner = new Owner()
    const other = new Owner()
    const access = fakeAccess()
    const { phone, menu, changed } = wired(async () => access)
    const letGo = vi.fn()

    await menu.show(owner)
    owner.close()
    expect(phone.keepAfterClose(other, letGo)).toBe(false)
    expect(phone.keepAfterClose(owner, letGo)).toBe(true)

    expect(access.stop).not.toHaveBeenCalled()
    expect(phone.state()).toEqual({ on: true, qr: QR, link: LINK })
    expect(phone.mirror(owner).alive).toBe(true)
    expect(letGo).not.toHaveBeenCalled()

    phone.stop()
    expect(access.stop).toHaveBeenCalledTimes(1)
    expect(letGo).toHaveBeenCalledTimes(1)
    expect(phone.mirror(owner).alive).toBe(false)
    expect(changed).toEqual([{ on: true, qr: QR, link: LINK }, { on: false }])
  })

  it('the next window to open takes over from the closed one, and the phone links again', async () => {
    const owner = new Owner()
    const next = new Owner()
    const access = fakeAccess()
    const { phone, card } = wired(async () => access)
    const letGo = vi.fn()

    await card('start', owner)
    phone.opened(next)
    expect(phone.owner()).toBe(owner)

    owner.close()
    phone.keepAfterClose(owner, letGo)
    phone.opened(next)

    expect(phone.owner()).toBe(next)
    expect(letGo).toHaveBeenCalledTimes(1)
    expect(access.endLinks).toHaveBeenCalledTimes(1)
    expect(access.wake).toHaveBeenCalledTimes(1)
    expect(phone.servedFor(next)).toBe(access)
    expect(phone.servedFor(owner)).toBeUndefined()
    expect(await card('read', next)).toEqual({ on: true, qr: QR, link: LINK })

    phone.stop()
    expect(letGo).toHaveBeenCalledTimes(1)
  })

  it('quit ends access; leaving Settings asks nothing of main, so access stays on', async () => {
    const owner = new Owner()
    const access = fakeAccess()
    const { phone, card, changed } = wired(async () => access)

    await card('start', owner)
    // Settings mounted again later reads the same access.
    expect(await card('read', owner)).toEqual({ on: true, qr: QR, link: LINK })
    expect(access.stop).not.toHaveBeenCalled()

    phone.stop()
    expect(access.stop).toHaveBeenCalledTimes(1)
    expect(changed.at(-1)).toEqual({ on: false })
  })

  it('a Stop while starting wins: the started access is ended and nothing turns on', async () => {
    const owner = new Owner()
    const access = fakeAccess()
    let serve!: (value: PhoneAccess) => void
    const { card, changed, failed } = wired(
      () => new Promise<PhoneAccess>((resolve) => (serve = resolve)),
    )

    const starting = card('start', owner)
    await card('stop', owner)
    serve(access)

    expect(await starting).toEqual({ on: false })
    expect(access.stop).toHaveBeenCalledTimes(1)
    expect(changed).toEqual([])
    expect(failed).not.toHaveBeenCalled()
  })

  it('a start that fails says so once and stays off', async () => {
    const owner = new Owner()
    const { card, changed, failed } = wired(async () => {
      throw new Error('fictional listen failure')
    })

    expect(await card('start', owner)).toEqual({ on: false })
    expect(failed).toHaveBeenCalledTimes(1)
    expect(changed).toEqual([])
  })
})

describe('the preload bridge', () => {
  it('is offered only to a window given the phone access argument', async () => {
    const { phoneAccessBridge } = await import('../src/preload/phone-access')
    const invoke = vi.fn()
    expect(phoneAccessBridge({ invoke }, ['electron', '--other'])).toEqual({})
    expect(
      Object.keys(phoneAccessBridge({ invoke }, ['--brocrew-phone-access']).phoneAccess!),
    ).toEqual(['read', 'start', 'stop', 'onChanged', 'onShow'])
  })
})

it('a failed bind leaves no heartbeat and normal start and stop still work', async () => {
  const occupying = createServer()
  const listening = once(occupying, 'listening')
  occupying.listen(0, '127.0.0.1')
  await listening
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  try {
    const { port } = occupying.address() as AddressInfo
    const before = vi.getTimerCount()
    await expect(servePhoneOver({}, { port })).rejects.toMatchObject({ code: 'EADDRINUSE' })
    const afterFailure = vi.getTimerCount()

    const running = await servePhoneOver({})
    const duringAccess = vi.getTimerCount()
    await running.stop()

    expect(duringAccess).toBe(afterFailure + 1)
    expect(vi.getTimerCount()).toBe(afterFailure)
    expect(afterFailure).toBe(before)
  } finally {
    vi.useRealTimers()
    await new Promise<void>((resolve, reject) =>
      occupying.close((error) => (error ? reject(error) : resolve())),
    )
  }
})

it('only the phone page origin can request an event upgrade', () => {
  const origin = new URL(LINK).origin
  expect(isPhoneEventUpgrade({ url: '/events', headers: { origin } }, origin)).toBe(true)
  const other = 'https://other.invalid'
  expect(isPhoneEventUpgrade({ url: '/events', headers: { origin: other } }, origin)).toBe(false)
  expect(isPhoneEventUpgrade({ url: '/events', headers: {} }, origin)).toBe(false)
  expect(isPhoneEventUpgrade({ url: '/', headers: { origin } }, origin)).toBe(false)
})
