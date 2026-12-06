import { expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { Provider } from '@brobot2/shared'
import { providersBridge, providerConnectionFixtures } from '../../look/fixtures/providers'
import {
  connectionsCardCleanUp,
  fictionalAddedKey,
  mountConnections,
  saveKeyNamed,
  settle,
} from './connections-card.fixture'

connectionsCardCleanUp()

/** The provider's page with one key added through the sheet; `check` answers the key's check. */
async function addAKey(
  provider: Provider,
  check: () => Promise<{ ok: true }>,
  more: Record<string, unknown> = {},
) {
  providersBridge()
  const stood = window.api.runtime.apiKeyStatus
  const added = fictionalAddedKey(provider)
  let saved = false
  Object.assign(window.api.runtime, {
    providerConnections: async () =>
      saved ? [...providerConnectionFixtures(), added] : providerConnectionFixtures(),
    addProviderConnection: async () => {
      saved = true
      return { connection: added }
    },
    // The added key is on file once it is saved; the others stand as they were.
    apiKeyStatus: async (asked: { provider: Provider; connectionId?: string }) =>
      asked.connectionId === added.id
        ? { provider, set: saved, setAt: saved ? 1 : null, inUse: false }
        : stood(asked),
    checkApiKey: check,
    onProvidersChanged: () => () => {},
  })
  const m = mountConnections(provider, {
    apiKey: { checkSpends: ref(undefined), keySaid: ref(null), keyStatus: ref(null) },
    keyStatus: { provider, set: true, setAt: 1, inUse: true },
    ...more,
  })
  await settle()
  m.q('connection-add').click()
  await settle()
  m.q('connection-add-api-key').click()
  await settle()
  await saveKeyNamed(added.name)
  await settle()
  return added
}

/** The status words a connection shows, in its pane and in its list row. */
function statusOf(id: string): string[] {
  const pane = document.querySelector(`[data-cy=provider-connection][data-connection="${id}"]`)
  const rows = [...document.querySelectorAll('[data-cy=connection-row]')].filter((row) =>
    row.textContent?.includes('Fictional bakery'),
  )
  return [pane, ...rows].map((one) => one?.querySelector('.standing')?.textContent?.trim() ?? '')
}

/** While the card is busy a re-read updates the rows shown and appends none. */
it.each(['claude', 'codex'] as const)(
  '%s: an added key is checked even while the list does not show its row yet',
  async (provider: Provider) => {
    const check = vi.fn(async () => ({ ok: true as const }))
    const added = await addAKey(provider, check, { keepControls: true })
    expect(check).toHaveBeenCalledWith({ provider, connectionId: added.id })
  },
)

it.each(['claude', 'codex'] as const)(
  '%s: an added key reads Checking… while its check runs, then Ready',
  async (provider: Provider) => {
    let answer!: (said: { ok: true }) => void
    const check = vi.fn(
      () =>
        new Promise<{ ok: true }>((done) => {
          answer = done
        }),
    )
    const added = await addAKey(provider, check)
    expect(check).toHaveBeenCalled()
    expect(statusOf(added.id)).toEqual(['Checking…', 'Checking…'])
    answer({ ok: true })
    await settle()
    expect(statusOf(added.id)).toEqual(['Ready', 'Ready'])
  },
)
