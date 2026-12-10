import { afterEach, describe, expect, it } from 'vitest'
import {
  readProviderSetup,
  type ProviderSetupSays,
} from '../../src/renderer/src/lib/provider-setup'

/** Main's setup facts, read for the setup window: `readProviderSetup` asks main for them. */

const WITH_INSTALL: ProviderSetupSays = {
  tool: 'Claude Code',
  install: { command: 'npm install -g a-test-tool', docs: 'https://example.invalid/install' },
  signInCommand: 'a-test-tool login',
  platform: 'macOS',
  shell: 'Terminal',
}

afterEach(() => {
  delete (window as unknown as { api?: unknown }).api
})

describe('§2 · readProviderSetup is main’s answer or null, never a throw', () => {
  it('⛔ no bridge method → null; ⛔ a read that rejects → null; ⚑ a read that answers → its answer', async () => {
    const answer = { claude: WITH_INSTALL, codex: null, opencode: null }
    const client = { providerSetup: () => Promise.resolve(answer) }
    Reflect.deleteProperty(client, 'providerSetup')
    await expect(readProviderSetup(client)).resolves.toBeNull()

    client.providerSetup = () => Promise.reject(new Error('main did not answer'))
    await expect(readProviderSetup(client)).resolves.toBeNull()

    client.providerSetup = () => Promise.resolve(answer)
    await expect(readProviderSetup(client)).resolves.toEqual(answer)
  })
})
