import { expect, it } from 'vitest'
import { nextTick, type Component } from 'vue'
import { runtime } from './runtime-screen-fixture'
import { mount } from './harness'
import { standInForMainsCount } from './mains-waiting-count'

/**
 * 731 · the rail's badge is the number the main process counts, the same one the Dock shows: the
 * window reads it once, takes every push, and keeps no count of its own.
 */
export function registerRootAttentionCases(RuntimeScreen: Component) {
  it('the rail badge is the number main read, then every number main pushes', async () => {
    const main = standInForMainsCount(3)
    const m = mount(RuntimeScreen, {})
    const badge = () => m.all('waiting-badge')[0]?.textContent?.trim()
    await expect.poll(badge).toBe('3')
    expect(main.reads()).toBe(1)
    main.push(5)
    await nextTick()
    expect(badge()).toBe('5')
    main.push(0)
    await nextTick()
    expect(m.all('waiting-badge')).toHaveLength(0)
  })

  it('draws no badge of its own from the queue it reads, and stops listening when it goes', async () => {
    const main = standInForMainsCount(null)
    runtime.personsQueue.mockClear()
    const screen = mount(RuntimeScreen, {})
    await expect.poll(() => runtime.personsQueue.mock.calls.length).toBeGreaterThan(0)
    // Whatever the window's own reads hold, no badge is drawn until main has counted.
    expect(screen.all('waiting-badge')).toHaveLength(0)
    expect(main.listening()).toBe(1)
    screen.unmount()
    expect(main.listening()).toBe(0)
  })
}
