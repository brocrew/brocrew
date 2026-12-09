import { describe, expect, it } from 'vitest'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'
import { rulesWritesATurnLater } from './lib/rules-writes-a-turn-later'

/**
 * Read the store as soon as the call answers. The second run delays the command by a turn
 * so a caller that returns before the write fails the test.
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

describe('…when the write starts a turn later', () => {
  theCases(rulesWritesATurnLater)
})
