import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { LaunchInstructionsRead } from '../src/main/prepare-agent'
import { NO_INSTRUCTIONS } from '../src/main/runtime/host-split/hosted-session'
import type { RuntimeHost } from './helpers/test-host'
import { F093World } from './lib/f093-host'
import { RecordingSink } from './lib/host-fixture'

/**
 * 1572 · opening a conversation the window does not control read the agent's rules, memory and
 * project files one after another on the main thread, up to 0.7 s on a busy disk. Only the launch
 * record shows them, so they are read when that is opened, and never for a running launch, which
 * holds what it was told.
 */
let world: F093World
let host: RuntimeHost
/** What the files say now. */
let onDisk: string
/** Each reading of the files, by what it was for. */
let reads: ('a-launch' | 'a-look')[]
const otherWindow = new RecordingSink('webContents:2')

const read = (use: 'a-launch' | 'a-look'): LaunchInstructionsRead => {
  reads.push(use)
  return {
    instructions: { ...NO_INSTRUCTIONS, composed: onDisk, note: 'Read at launch.' },
    systemHint: onDisk,
  }
}

beforeEach(async () => {
  world = new F093World()
  reads = []
  onDisk = 'As the agent was told.'
  host = world.buildHost(true, {
    readInstructions: (_provider, _cwd, _home, context, _pack, use) => ({ ...read(use), context }),
  })
})
afterEach(() => world.dispose())

it('a running conversation opens without a read, and its launch record is what it was told', async () => {
  const sessionId = await world.open(host, 'claude', 'organiser')
  onDisk = 'Changed since.'
  reads = []

  const looked = await host.look(sessionId, otherWindow, false)
  expect(looked.handover).toBe('recorded')
  expect(looked.instructions).toBeUndefined()

  const given = await host.whatThisAgentWasGiven(sessionId)
  expect(given.instructions?.composed).toBe('As the agent was told.')
  expect(reads).toEqual([])
})

it('a running Codex conversation lists the files Codex reported, without a read', async () => {
  const file = join(world.project, 'AGENTS.md')
  world.end.reportedSources = [file]
  const sessionId = await world.open(host, 'codex', 'organiser')
  reads = []

  expect((await host.look(sessionId, otherWindow, false)).instructions).toBeUndefined()
  const given = await host.whatThisAgentWasGiven(sessionId)
  expect(given.instructions?.provider.map((one) => one.path)).toEqual([file])
  expect(reads).toEqual([])
})

it('a stopped conversation opens without a read, and its launch record reads the files once', async () => {
  const sessionId = await world.open(host, 'claude', 'organiser')
  await host.close(sessionId, world.window)
  reads = []

  const looked = await host.look(sessionId, otherWindow, false)
  expect(looked.instructions).toBeUndefined()
  expect(reads).toEqual([])

  const given = await host.whatThisAgentWasGiven(sessionId)
  expect(given.instructions).toMatchObject({
    composed: 'As the agent was told.',
    note: 'Read at launch.',
  })
  expect(reads).toEqual(['a-look'])
})
