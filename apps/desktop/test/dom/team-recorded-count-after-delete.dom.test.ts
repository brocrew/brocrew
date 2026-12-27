import { afterEach, beforeEach, expect, it } from 'vitest'
import { conv, readingOf } from './forest-fixture'
import { mount } from './harness'
import {
  changedInItsTurn,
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

    count = 0
    await changedInItsTurn({ what: 'conversations' }, { what: 'work' })
    await expect.poll(() => screen.all('forest-empty').length).toBe(1)
    screen.q('team-tab-roster').click()
    await expect
      .poll(() => screen.q('team-recorded-editor').textContent?.trim())
      .toBe('0 conversations')
  } finally {
    runtime.agentIdentities.mockImplementation(roster)
  }
})
