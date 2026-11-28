import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentRulesBook } from '../src/main/database/agents'
import { ApiKeys } from '../src/main/runtime/api-keys'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

/**
 * Card 327 W5b: rules marked seen, and a sealed key's forget, are written by the time the door
 * answers. Every expectation reads the store the moment the caller answers. The second run makes
 * each command start a turn later, as it will once the writer runs on its own worker, so a caller
 * that does not await one answers before its write.
 */
const scratch = hostsOverAScratchDatabase('fictional-agent-rules-')
const later = () => new Promise<void>((resolve) => setImmediate(resolve))

function aTurnLater(rules: AgentRulesBook): AgentRulesBook {
  return {
    markInstructionsSeen: async (...said) => (await later(), rules.markInstructionsSeen(...said)),
  }
}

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
  theCases((host) => {
    const at = host as unknown as { rulesBook: AgentRulesBook }
    at.rulesBook = aTurnLater(at.rulesBook)
    return host
  })
})

describe('a key an earlier version sealed', () => {
  const folders: string[] = []
  afterEach(() => folders.splice(0).forEach((one) => rmSync(one, { recursive: true, force: true })))

  it('is forgotten by the time a save or a removal answers, even a turn later', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'fictional-sealed-keys-'))
    folders.push(folder)
    const sealed = new Set(['claude', 'codex'])
    const keys = await ApiKeys.open(folder, () => 5, {
      hasSealedApiKey: (provider) => sealed.has(provider),
      forgetSealedApiKey: async (provider) => (await later(), void sealed.delete(provider)),
    })
    expect(await keys.set('claude', 'fictional-sealed-key-0000000000')).toBeNull()
    expect(sealed.has('claude')).toBe(false)
    expect(await keys.remove('codex')).toBe(true)
    expect(sealed.has('codex')).toBe(false)
  })
})
