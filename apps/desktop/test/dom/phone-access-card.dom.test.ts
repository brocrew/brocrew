import { afterEach, expect, it, vi } from 'vitest'
import SettingsScreen from '../../src/renderer/src/components/SettingsScreen.vue'
import type { PhoneAccessState } from '../../src/shared/phone-access-setting'
import { providersBridge } from '../../look/fixtures/providers'
import { themesBridge } from '../../look/fixtures/themes'
import { mount, unmountAll } from './harness'
import { disposeRuntimeScreenFixture, installRuntimeScreenFixture } from './runtime-screen-fixture'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

// A made-up 1×1 picture standing in for main's QR code.
const QR =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg=='
// A made-up link standing in for the one phone pairing opens.
const LINK = 'http://192.0.2.1:1/#fictional'

afterEach(() => {
  unmountAll()
  Reflect.deleteProperty(window, 'api')
})

/** Main's side of phone access: one state, and every Settings told when it moves. */
function phoneMain() {
  let state: PhoneAccessState = { on: false }
  const listeners = new Set<(state: PhoneAccessState) => void>()
  let show: (() => void) | undefined
  const tell = (next: PhoneAccessState): PhoneAccessState => {
    state = next
    for (const listener of listeners) listener(next)
    return next
  }
  const bridge = {
    read: vi.fn(async () => state),
    start: vi.fn(async () => tell({ on: true, qr: QR, link: LINK })),
    stop: vi.fn(async () => tell({ on: false })),
    onChanged: vi.fn((listener: (state: PhoneAccessState) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }),
    onShow: (listener: () => void) => {
      show = listener
      return () => (show = undefined)
    },
  }
  return { bridge, tell, listeners, menu: () => show?.() }
}

function general(phone?: ReturnType<typeof phoneMain>) {
  providersBridge()
  themesBridge('brocrew')
  if (phone) window.api = { ...window.api, phoneAccess: phone.bridge }
  return mount(
    SettingsScreen,
    { tab: 'general', capabilities: null, warnings: null, clock: 0 },
    { width: 1000, height: 900 },
  )
}

const button = (m: ReturnType<typeof general>) => m.q('phone-access-button') as HTMLButtonElement

it('Show QR code shows the code in the card; Stop phone access takes it away', async () => {
  const phone = phoneMain()
  const m = general(phone)

  await vi.waitFor(() => expect(phone.bridge.read).toHaveBeenCalled())
  const card = m.q('phone-access')
  expect(card.querySelector('h2')!.textContent).toBe('Phone access')
  expect(card.textContent).toContain('Use BroCrew from your phone on the same Wi-Fi.')
  expect(button(m).textContent!.trim()).toBe('Show QR code')
  expect(m.all('phone-access-qr')).toHaveLength(0)
  // Under Recovery copy, at the top of General.
  expect(m.q('recovery-retention').nextElementSibling).toBe(card)
  // Drawn like the other General cards.
  const iconBox = (cy: string) => m.q(cy).querySelector('.setting-icon')!.getBoundingClientRect()
  expect(iconBox('phone-access').width).toBe(iconBox('attention-signals').width)
  expect(iconBox('phone-access').width).toBeGreaterThan(20)

  button(m).click()
  await vi.waitFor(() => expect(m.all('phone-access-qr')).toHaveLength(1))
  const image = m.q('phone-access-qr') as HTMLImageElement
  expect(image.getAttribute('src')).toBe(QR)
  expect(image.alt).toBe('Phone access QR code')
  expect(card.textContent).toContain('Scan with your phone on the same Wi-Fi. Keep this Mac awake.')
  expect(card.textContent).not.toContain('Use BroCrew from your phone')
  expect(button(m).textContent!.trim()).toBe('Stop phone access')
  expect(phone.bridge.start).toHaveBeenCalledTimes(1)
  // With the code shown, the icon and the button sit at the top of the card.
  expect(button(m).getBoundingClientRect().top).toBeCloseTo(iconBox('phone-access').top, 0)

  button(m).click()
  await vi.waitFor(() => expect(m.all('phone-access-qr')).toHaveLength(0))
  expect(button(m).textContent!.trim()).toBe('Show QR code')
  expect(card.textContent).toContain('Use BroCrew from your phone on the same Wi-Fi.')
  expect(phone.bridge.stop).toHaveBeenCalledTimes(1)
})

it('follows access that ends or starts elsewhere, and leaving Settings does not stop it', async () => {
  const phone = phoneMain()
  const m = general(phone)
  await vi.waitFor(() => expect(phone.listeners.size).toBe(1))

  phone.tell({ on: true, qr: QR, link: LINK })
  await vi.waitFor(() => expect(m.all('phone-access-qr')).toHaveLength(1))
  phone.tell({ on: false })
  await vi.waitFor(() => expect(m.all('phone-access-qr')).toHaveLength(0))
  expect(button(m).textContent!.trim()).toBe('Show QR code')

  button(m).click()
  await vi.waitFor(() => expect(m.all('phone-access-qr')).toHaveLength(1))
  m.unmount()
  expect(phone.listeners.size).toBe(0)
  expect(phone.bridge.stop).not.toHaveBeenCalled()

  // Back on General later: the code is still there.
  const again = general(phone)
  await vi.waitFor(() => expect(again.all('phone-access-qr')).toHaveLength(1))
})

it('shows no card where phone access does not exist', async () => {
  const m = general()
  await vi.waitFor(() => expect(m.all('recovery-retention')).toHaveLength(1))
  expect(m.all('phone-access')).toHaveLength(0)
  expect(m.host.textContent).not.toContain('Phone access')
})

it('View, Phone access opens Settings, General with the card', async () => {
  installRuntimeScreenFixture()
  try {
    const phone = phoneMain()
    window.api = { ...window.api, phoneAccess: phone.bridge }
    const m = mount(RuntimeScreen, {}, { width: 1200, height: 800 })
    await vi.waitFor(() => expect(m.all('settings-screen')).toHaveLength(0))

    phone.menu()
    phone.tell({ on: true, qr: QR, link: LINK })
    await vi.waitFor(() => expect(m.all('phone-access-qr')).toHaveLength(1))
    expect(m.q('settings-screen').querySelector('#settings-panel-general')).not.toBeNull()
    // The same button as the card's own: one control, reached both ways.
    expect((m.q('phone-access-copy') as HTMLButtonElement).textContent?.trim()).toBe('Copy link')
  } finally {
    disposeRuntimeScreenFixture()
  }
})

it('Copy link beside Stop copies the link and shows no address', async () => {
  const phone = phoneMain()
  const written: string[] = []
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn(async (text: string) => void written.push(text)) },
  })
  const m = general(phone)
  await vi.waitFor(() => expect(phone.bridge.read).toHaveBeenCalled())
  expect(m.all('phone-access-copy')).toHaveLength(0)
  button(m).click()
  await vi.waitFor(() => expect(m.all('phone-access-copy')).toHaveLength(1))
  const copy = m.q('phone-access-copy') as HTMLButtonElement
  expect(copy.textContent?.trim()).toBe('Copy link')
  expect(m.q('phone-access').textContent).not.toContain(LINK)
  copy.click()
  await vi.waitFor(() => expect(written).toEqual([LINK]))
  expect(copy.textContent?.trim()).toBe('Copy link')
  expect(m.q('phone-access').querySelector('[role=status]')).toBeNull()
})

it('a refused copy says so in the card, keeps the label, and clears when access stops', async () => {
  const phone = phoneMain()
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn(async () => Promise.reject(new Error('refused'))) },
  })
  const m = general(phone)
  await vi.waitFor(() => expect(phone.bridge.read).toHaveBeenCalled())
  button(m).click()
  await vi.waitFor(() => expect(m.all('phone-access-copy')).toHaveLength(1))
  const copy = m.q('phone-access-copy') as HTMLButtonElement
  copy.click()
  const card = m.q('phone-access')
  await vi.waitFor(() =>
    expect(card.querySelector('[role=status]')?.textContent).toBe("Couldn't copy the link."),
  )
  expect(copy.textContent?.trim()).toBe('Copy link')
  expect(card.textContent).not.toContain(LINK)
  button(m).click()
  await vi.waitFor(() => expect(card.querySelector('[role=status]')).toBeNull())
})

it('a refused copy does not outlive access stopping in another window', async () => {
  const phone = phoneMain()
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn(async () => Promise.reject(new Error('refused'))) },
  })
  const m = general(phone)
  await vi.waitFor(() => expect(phone.bridge.read).toHaveBeenCalled())
  button(m).click()
  await vi.waitFor(() => expect(m.all('phone-access-copy')).toHaveLength(1))
  ;(m.q('phone-access-copy') as HTMLButtonElement).click()
  const card = m.q('phone-access')
  await vi.waitFor(() => expect(card.querySelector('[role=status]')).not.toBeNull())
  phone.tell({ on: false })
  await vi.waitFor(() => expect(card.querySelector('[role=status]')).toBeNull())
  phone.tell({ on: true, qr: QR, link: LINK })
  await vi.waitFor(() => expect(m.all('phone-access-copy')).toHaveLength(1))
  expect(card.querySelector('[role=status]')).toBeNull()
})
