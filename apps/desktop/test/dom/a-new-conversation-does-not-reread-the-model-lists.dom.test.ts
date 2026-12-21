import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ProvidersChangedMessage } from '../../src/shared/runtime-ipc'
import { createModelLists } from '../lib/model-lists-fixture'
import { mount } from './harness'
import {
  changed,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  replaceFixtureModelLists,
} from './runtime-screen-fixture'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

/**
 * Every conversation that starts tells the window its agents moved (their counts). The model lists
 * are read again only when something in them moved: a last pick, a hand-added model, a new
 * program version, said as that provider's models moving.
 */
async function aScreen() {
  const listeners: ((message: ProvidersChangedMessage) => void)[] = []
  window.api.runtime.onProvidersChanged = vi.fn((listener) => {
    listeners.push(listener)
    return () => undefined
  })
  const lists = createModelLists(() => window.api.runtime)
  const reread = vi.spyOn(lists, 'reread')
  replaceFixtureModelLists(lists)
  mount(RuntimeScreen, {})
  await vi.waitFor(() => expect(listeners.length).toBeGreaterThan(0))
  const providersMoved = (message: ProvidersChangedMessage) => {
    for (const listener of listeners) listener(message)
  }
  return { reread, providersMoved }
}

it('a conversation starting moves the agents, and no model list is read again for it', async () => {
  const { reread } = await aScreen()
  reread.mockClear()
  changed({ what: 'agents' })
  changed({ what: 'agents' })
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(reread).not.toHaveBeenCalled()
})

it('a provider whose models moved has its lists read again, and only that provider', async () => {
  const { reread, providersMoved } = await aScreen()
  reread.mockClear()
  providersMoved({ what: 'models', provider: 'codex' })
  await vi.waitFor(() => expect(reread).toHaveBeenCalledExactlyOnceWith('codex'))
})
