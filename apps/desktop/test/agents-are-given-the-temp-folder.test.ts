import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { withAgentLaunch } from '../src/main/agent-launch'
import type { AgentFolderOps } from '../src/main/prepare-agent'
import type { DoorOfTheHost } from '../src/main/providers'
import type { InstructionContext } from '../src/main/runtime/factory-text'
import { thisConversationSpans } from '../src/main/runtime/factory-text'
import { makeTempFolder, tempFolder } from '../src/main/temp-files/folder'

let data: string
beforeEach(() => {
  data = mkdtempSync(join(tmpdir(), 'brocrew temp folder '))
})
afterEach(() => rmSync(data, { recursive: true, force: true }))

const context: InstructionContext = {
  profileSlug: 'mira',
  displayName: 'Mira',
  cwd: '/work',
  startedBy: null,
  root: null,
} as InstructionContext

it('gives a start the shared folder, and one of its own named by its address', async () => {
  const work = join(data, 'W52')
  const folders: AgentFolderOps = {
    resolveCwd: () => work,
    readProviderConfig: () => {
      throw new Error('not read here')
    },
    tempFolder: () => makeTempFolder(data),
    agentFolder: (_profileId, cwd) => (cwd === work ? data : undefined),
  }
  const door = {
    recorded: () => [],
    launch: async () => ({ runtime: new FakeRuntime('claude'), folder: '/home' }),
  } as unknown as DoorOfTheHost
  const launched = await withAgentLaunch(door, folders).launchAgent({
    provider: 'claude',
    connectionId: 'fictional',
    profileId: 'mira',
    address: 'W3.7.12',
    folder: work,
    context: () => context,
    pack: undefined,
    isCurrent: () => true,
    inUseUntil: Promise.resolve(),
    owned: async (_what, run) => run(),
  })
  expect(launched.folderOptions).toEqual({
    providerHome: '/home',
    tempFolder: tempFolder(data),
    scratchFolder: join(tempFolder(data), 'W3.7.12'),
    agentFolder: data,
  })
  expect(existsSync(tempFolder(data))).toBe(true)
  expect(existsSync(work), 'an empty one may have gone with another conversation').toBe(true)
})

it('tells an agent that its folder was gone and is a new one, only where that is so', async () => {
  const work = join(data, 'W53')
  const seen: InstructionContext[] = []
  const folders: AgentFolderOps = {
    resolveCwd: () => work,
    readProviderConfig: () => {
      throw new Error('not read here')
    },
    agentFolder: () => data,
    readInstructions: (_provider, _cwd, _home, asked) => {
      seen.push(asked)
      return { instructions: { sources: [] }, systemHint: undefined } as unknown as ReturnType<
        NonNullable<AgentFolderOps['readInstructions']>
      >
    },
  }
  const door = {
    recorded: () => [],
    launch: async () => ({ runtime: new FakeRuntime('claude'), folder: '/home' }),
  } as unknown as DoorOfTheHost
  for (let start = 0; start < 2; start++)
    await withAgentLaunch(door, folders).launchAgent({
      provider: 'claude',
      connectionId: 'fictional',
      profileId: 'mira',
      address: 'W53',
      folder: work,
      context: () => context,
      pack: undefined,
      isCurrent: () => true,
      inUseUntil: Promise.resolve(),
      owned: async (_what, run) => run(),
    })
  const told = seen.map((one) => thisConversationSpans(one, undefined, 'claude').text)
  expect(told[0]).toContain('- That folder was gone, so BroCrew made it again, empty.')
  expect(told[1]).not.toContain('That folder was gone')
})

it('tells an agent the folder and that it is cleared, and says nothing where there is none', () => {
  const told = (more: Partial<InstructionContext>): string =>
    thisConversationSpans({ ...context, ...more }, undefined, 'claude').text
  expect(told({ tempFolder: '/data/tmp' })).toContain(
    '- Put throwaway files in `/data/tmp`, one folder per job. BroCrew deletes what is unused for 7 days, code copies too: keep what is worth keeping in your own folder.',
  )
  expect(told({})).not.toContain('throwaway')
})
