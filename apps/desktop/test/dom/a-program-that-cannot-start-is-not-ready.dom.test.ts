import { beforeEach, expect, it, vi } from 'vitest'
import { providersBridge } from '../../look/fixtures/providers'
import {
  connectionsCardCleanUp,
  fictionalAddedKey,
  mountConnections,
  settle,
} from './connections-card.fixture'

connectionsCardCleanUp()
beforeEach(() => providersBridge())

const DID_NOT = { said: "Codex couldn't start. Try again.", printed: 'fictional: it gave up' }

it.each([
  { what: 'did not start', didNotStart: DID_NOT, reads: "Can't start", details: 1 },
  {
    what: 'did not start and printed nothing',
    didNotStart: { said: DID_NOT.said },
    reads: "Can't start",
    details: 0,
  },
  { what: 'starts', didNotStart: undefined, reads: 'Ready', details: 0 },
])('a sign-in whose program $what reads $reads', async ({ didNotStart, reads, details }) => {
  const m = mountConnections('codex', { didNotStart })
  await settle()
  expect(m.q('connection-status').textContent?.trim()).toBe(reads)
  expect(m.all('provider-did-not-start').map((one) => one.textContent)).toEqual(
    didNotStart === undefined ? [] : [DID_NOT.said],
  )
  expect(m.all('error-details-text').map((one) => one.textContent)).toEqual(
    details === 0 ? [] : [DID_NOT.printed],
  )
})

it('a sign-in that is missing says so first, whatever its program did', async () => {
  const m = mountConnections('codex', {
    didNotStart: DID_NOT,
    signInAuth: { state: 'absent', reason: 'Not signed in' },
  })
  await settle()
  expect(m.q('connection-status').textContent?.trim()).not.toBe("Can't start")
  expect(m.all('provider-did-not-start')).toHaveLength(0)
})

it('Check again on a key asks its program too', async () => {
  providersBridge(true)
  const added = fictionalAddedKey('codex')
  Reflect.set(window.api.runtime, 'providerConnections', async () => [added])
  Reflect.set(window.api.runtime, 'checkApiKey', async () => ({ accepted: true }))
  const onCheckProgram = vi.fn()
  const m = mountConnections('codex', { onCheckProgram })
  await expect.poll(() => m.all('provider-key-check').length).toBe(1)
  const check = m.q('provider-key-check') as HTMLButtonElement
  await expect.poll(() => check.disabled).toBe(false)
  check.click()
  expect(onCheckProgram).toHaveBeenCalledExactlyOnceWith(added.id)
})
