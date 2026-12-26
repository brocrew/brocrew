import { afterEach, describe, expect, it, vi } from 'vitest'
import DiskStrip from '../../src/renderer/src/components/DiskStrip.vue'
import { mount, unmountAll } from './harness'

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
})
