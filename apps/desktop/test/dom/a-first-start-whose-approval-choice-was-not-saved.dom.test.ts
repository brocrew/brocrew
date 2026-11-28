import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  agentStore,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
} from './runtime-screen-fixture'
import type { AgentIdentities, CreatedSession } from '../../src/shared/runtime-ipc'
import { META, mount } from './harness'

/**
 * The person's very first start: they choose how agents work, type their words and press Send. The
 * conversation starts, and then saving their choice fails. The launcher says so and gives the words
 * back. The conversation that started for those words must not be left running behind that: it is
 * either the one the words go to, or it is stopped. Otherwise the rail gains a conversation the
 * person never saw, and pressing Send again starts a second one.
 */

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

const NEVER_CHOSEN: AgentIdentities = {
  identities: [],
  use: [],
  foldersWithoutARow: [],
  defaultApprovalMode: 'ask',
  defaultApprovalModeChosen: false,
  externalMcpServers: [],
}

const WORDS = 'Plan the fictional garden.'

beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

it('a first start whose approval choice was not saved leaves no conversation behind the refusal', async () => {
  runtime.agentIdentities.mockResolvedValue(NEVER_CHOSEN)
  const bridge = window.api.runtime as unknown as Record<string, unknown>
  const close = vi.fn(async () => {})
  bridge.close = close
  bridge.setDefaultApprovalMode = vi.fn(async () => {
    throw new Error('the fictional settings write failed')
  })
  runtime.createSession.mockResolvedValue({
    ...META,
    sessionId: 'fictional-first',
  } as CreatedSession)

  const screen = mount(RuntimeScreen, {})
  await expect.poll(() => agentStore.loaded.value).toBe(true)
  await expect.poll(() => screen.all('choose-auto').length).toBe(1)
  screen.q('choose-auto').click()
  const input = screen.q('prompt-input') as HTMLTextAreaElement
  input.value = WORDS
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await expect.poll(() => (screen.q('send-prompt') as HTMLButtonElement).disabled).toBe(false)
  screen.q('send-prompt').click()

  // The start happened, and the launcher reports the failed save with the words given back.
  await expect.poll(() => runtime.createSession.mock.calls.length).toBe(1)
  await expect
    .poll(() => screen.host.textContent ?? '')
    .toContain('the fictional settings write failed')
  expect((screen.q('prompt-input') as HTMLTextAreaElement).value).toBe(WORDS)

  // The conversation that started for these words either took them or was stopped.
  const tookThem = runtime.send.mock.calls.length
  const stopped = close.mock.calls.length
  expect(tookThem + stopped).toBeGreaterThan(0)
})
