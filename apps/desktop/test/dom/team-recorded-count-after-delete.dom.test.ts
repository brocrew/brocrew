import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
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

it('refreshes Team after work changes and stops requesting its forest on another page', async () => {
  const m = mount(RuntimeScreen, {})
  m.q('rail-team').click()
  await expect.poll(() => m.all('team-tab-forest').length).toBe(1)
  m.q('team-tab-forest').click()
  await nextTick()
  await expect.poll(() => m.all('forest-empty').length).toBe(1)
  const firstReads = runtime.forestReading.mock.calls.length
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  runtime.forestReading.mockResolvedValueOnce(readingOf([conv('neri', null)]))
  changed({ what: 'work' })
  changed({ what: 'conversations' })
  await vi.advanceTimersByTimeAsync(1)
  expect(runtime.forestReading).toHaveBeenCalledTimes(firstReads)
  expect(m.all('forest-empty')).toHaveLength(1)
  m.q('team-tab-roster').click()
  await nextTick()
  m.q('team-tab-forest').click()
  await vi.advanceTimersByTimeAsync(0)
  expect(runtime.forestReading).toHaveBeenCalledTimes(firstReads + 1)
  await expect.poll(() => m.all('forest-drawn')[0]?.textContent).toBe('1 conversation')

  changed({ what: 'work' })
  await vi.advanceTimersByTimeAsync(1)
  expect(runtime.forestReading).toHaveBeenCalledTimes(firstReads + 1)
  m.q('forest-window-week').click()
  await vi.advanceTimersByTimeAsync(0)
  expect(runtime.forestReading).toHaveBeenCalledTimes(firstReads + 2)
  expect(runtime.forestReading).toHaveBeenLastCalledWith({ is: 'the-workspace', window: 'week' })
  m.q('new-conversation').click()
  await nextTick()
  const reads = runtime.forestReading.mock.calls.length
  changed({ what: 'work' })
  await nextTick()
  expect(runtime.forestReading).toHaveBeenCalledTimes(reads)
  expect(m.all('team-workspace')).toHaveLength(0)
  expect(m.q('prompt-input')).toBeTruthy()
})
