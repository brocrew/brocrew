import { describe, expect, it } from 'vitest'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

/**
 * Card 327 W5b: rules marked seen are written by the time the door answers, and before the roster
 * is told. Every expectation reads the store the moment the caller answers.
 */
const scratch = hostsOverAScratchDatabase('fictional-agent-rules-')
function theCases(made: (host: RuntimeHost) => RuntimeHost): void {
  it('rules marked seen, before the roster is told', async () => {
    const seenWhenTold: number[] = []
    const host = made(
      scratch.host({
        announce: ({ what }) => {
          if (what === 'agents') {
            seenWhenTold.push(scratch.store.instructionUnread('worker').seenThrough)
          }
        },
      }),
    )
    const window = new RecordingSink('webContents:1')
    const { sessionId } = await host.createSession(
      { provider: 'claude', profileId: 'worker' },
      window,
    )
    await host.close(sessionId, window)
    await host.instructAgent('worker', 'Rule one.', undefined, window)
    seenWhenTold.length = 0
    expect(await host.markAgentRulesSeen('worker', 1, window)).toBe(true)
    expect(scratch.store.instructionUnread('worker').seenThrough).toBe(1)
    expect(seenWhenTold).toEqual([1])
  })
}

describe('an agent’s rules marked seen are written when the door answers', () => {
  theCases((host) => host)
})
