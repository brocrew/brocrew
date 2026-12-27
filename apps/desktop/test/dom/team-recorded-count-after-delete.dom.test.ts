import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { conv, readingOf } from './forest-fixture'
import { mount } from './harness'
import {
  changed,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
} from './runtime-screen-fixture'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

it('refreshes the Team recorded count when another window deletes a conversation', async () => {
  const roster = runtime.agentIdentities.getMockImplementation()!
  const initial = await roster()
  let count = 1
  runtime.agentIdentities.mockImplementation(async () => ({
    ...initial,
    use: initial.use.map((use) => ({ ...use, conversations: count })),
  }))
  runtime.forestReading.mockImplementation(async (scope) =>
    readingOf(count ? [conv('fictional-edits', null, { identity: 'editor' })] : [], scope),
  )
  try {
    const screen = mount(RuntimeScreen, {})
    screen.q('rail-team').click()
    await expect
      .poll(() => screen.all('team-recorded-editor')[0]?.textContent?.trim())
      .toBe('1 conversation')
    screen.q('team-tab-forest').click()
    await expect.poll(() => screen.all('forest-drawn')[0]?.textContent).toBe('1 conversation')

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const reads = runtime.forestReading.mock.calls.length
    count = 0
    changed({ what: 'conversations' })
    changed({ what: 'work' })
    await vi.advanceTimersByTimeAsync(1)
    expect(runtime.forestReading).toHaveBeenCalledTimes(reads)
    await vi.advanceTimersByTimeAsync(5_000)
    await expect.poll(() => screen.all('forest-empty').length).toBe(1)
    screen.q('team-tab-roster').click()
    await expect
      .poll(() => screen.q('team-recorded-editor').textContent?.trim())
      .toBe('0 conversations')
  } finally {
    runtime.agentIdentities.mockImplementation(roster)
  }
})
