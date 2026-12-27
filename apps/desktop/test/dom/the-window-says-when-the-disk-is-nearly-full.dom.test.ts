import { afterEach, describe, expect, it, vi } from 'vitest'
import DiskStrip from '../../src/renderer/src/components/DiskStrip.vue'
import { mount, unmountAll } from './harness'
import { settleDom } from './settle-dom'

afterEach(() => {
  unmountAll()
  delete (window as unknown as { api?: unknown }).api
})

describe('the line about a nearly full disk', () => {
  it('stands while the disk is nearly full, leads to Storage, and goes once there is room', async () => {
    let full = true
    const open = vi.fn()
    ;(window as unknown as { api: unknown }).api = { storage: { nearlyFull: async () => full } }
    const strip = mount(DiskStrip, { onOpen: open })
    await expect.poll(() => strip.host.querySelector('[data-cy="disk-strip"]')).not.toBeNull()

    strip.host.querySelector<HTMLButtonElement>('[data-cy="disk-open"]')!.click()
    expect(open).toHaveBeenCalledOnce()

    full = false
    window.dispatchEvent(new Event('focus'))
    await expect.poll(() => strip.host.querySelector('[data-cy="disk-strip"]')).toBeNull()
  })

  it('keeps the warning when the next measurement is unavailable', async () => {
    const nearlyFull = vi
      .fn<() => Promise<boolean | null>>()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(null)
      .mockResolvedValue(false)
    ;(window as unknown as { api: unknown }).api = { storage: { nearlyFull } }
    const strip = mount(DiskStrip, {})
    const warning = () => strip.host.querySelector('[data-cy="disk-strip"]')
    await expect.poll(warning).not.toBeNull()

    window.dispatchEvent(new Event('focus'))
    await settleDom()
    expect(nearlyFull).toHaveBeenCalledTimes(2)
    expect(warning()).not.toBeNull()

    window.dispatchEvent(new Event('focus'))
    await expect.poll(warning).toBeNull()
  })

  it('does not restore the warning when an older reading finishes after a newer one', async () => {
    let finishOlderRead!: (value: boolean) => void
    const slow = new Promise<boolean>((resolve) => {
      finishOlderRead = resolve
    })
    const nearlyFull = vi
      .fn<() => Promise<boolean | null>>()
      .mockResolvedValueOnce(true)
      .mockReturnValueOnce(slow)
      .mockResolvedValue(false)
    ;(window as unknown as { api: unknown }).api = { storage: { nearlyFull } }
    const strip = mount(DiskStrip, {})
    const warning = () => strip.host.querySelector('[data-cy="disk-strip"]')
    await expect.poll(warning).not.toBeNull()

    window.dispatchEvent(new Event('focus'))
    window.dispatchEvent(new Event('focus'))
    await expect.poll(warning).toBeNull()
    expect(nearlyFull).toHaveBeenCalledTimes(3)

    finishOlderRead(true)
    await settleDom()
    expect(warning()).toBeNull()
  })
})
