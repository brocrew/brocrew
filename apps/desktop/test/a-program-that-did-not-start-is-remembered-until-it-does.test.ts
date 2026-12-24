import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthUnavailableError, ResumeError, StartFailed, StartRefused } from '@brobot2/runtime'
import { FakeProviderSessions } from '@brobot2/runtime/testing'
import { providerRecord, type Provider } from '@brobot2/shared'
import { createLaunchRegistry } from '../src/main/runtime/launch-registry'
import { ProviderCredentials } from '../src/main/runtime/host-split/provider-credentials'
import { FolderNotThere } from '../src/main/prepare-agent'
import type { ModelCatalogue } from '../src/shared/model-choice-contracts'
import type { ProviderVersion } from '../src/shared/runtime-ipc'
import { fixtureHostPaths, fixtureLaunches, RecordingSink } from './lib/host-fixture'
import { anOpenGate, ProviderDouble, type ResumeGate } from './lib/provider-double'
import { NULL_SESSION_STORE } from './lib/null-session-store'
import { RuntimeHost } from './helpers/test-host'

const PRINTED = 'fictional: the program gave up at the start'
const HERE = 'fictional-here'
const ON_A_SERVER = 'fictional-server'
const recorded = () => [{ id: HERE }, { id: ON_A_SERVER, sshHost: 'build-box' }]

function credentials() {
  const providersMoved = vi.fn()
  const askProviderForModels = vi.fn<(...asked: unknown[]) => Promise<ModelCatalogue>>()
  const launches = createLaunchRegistry()
  const known = new ProviderCredentials(
    () =>
      ({
        door: { recorded },
        providerVersions: async () => providerRecord(() => ({ version: '1.2.3', program: {} })),
      }) as never,
    {
      launches: () => launches,
      providersMoved,
      askProviderForModels,
      modelCatalogues: () => ({ setProviderVersion() {} }),
    } as never,
  )
  const said = async (provider: Provider) => (await known.providerVersions())[provider].didNotStart
  return { known, providersMoved, askProviderForModels, said }
}

it.each([
  ['claude', "Claude couldn't start. Try again."],
  ['codex', "Codex couldn't start. Try again."],
  ['opencode', "OpenCode couldn't start. Try again."],
] as const)('%s: a failed start is said until one works', async (provider, line) => {
  const { known, providersMoved, said } = credentials()
  expect(await said(provider)).toBeUndefined()

  known.aProgramDidNotStart(provider, HERE, PRINTED)
  expect(await said(provider)).toEqual({ said: line, printed: PRINTED })
  // The window reads its lists when it hears this, and those fail as well: it is told only once.
  known.aProgramDidNotStart(provider, HERE, undefined)
  expect(await said(provider)).toEqual({ said: line })
  expect(providersMoved.mock.calls).toEqual([[{ what: 'models', provider }]])

  known.aProgramStarted(provider, HERE)
  known.aProgramStarted(provider, HERE)
  expect(await said(provider)).toBeUndefined()
  expect(providersMoved).toHaveBeenCalledTimes(2)
})

it("a server's program says nothing about the one on this computer", async () => {
  const { known, said } = credentials()
  known.aProgramDidNotStart('codex', ON_A_SERVER, PRINTED)
  expect(await said('codex')).toBeUndefined()
  known.aProgramDidNotStart('codex', HERE, PRINTED)
  known.aProgramStarted('codex', ON_A_SERVER)
  expect(await said('codex')).toBeDefined()
})

const endedWhileListing = () =>
  new StartFailed('fictional', { printed: PRINTED, programEnded: true })
const notRunnable = () =>
  Object.assign(new Error('spawn EACCES'), { code: 'EACCES', syscall: 'spawn codex' })
const notThere = () =>
  Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT', syscall: 'spawn codex' })

it.each([
  ['claude', 'a program that ends', endedWhileListing, true],
  ['codex', 'a program that ends', endedWhileListing, true],
  ['claude', 'a program that cannot be run', notRunnable, true],
  ['codex', 'a program that cannot be run', notRunnable, true],
  // A program that isn't installed has its own words, and an unusable answer is no start.
  ['codex', 'a program that is not there', notThere, false],
  ['codex', 'an answer it cannot use', () => new StartFailed('fictional'), false],
  // Its list comes from its address, so it says nothing about its program.
  ['opencode', 'a program that ends', endedWhileListing, false],
] as const)('%s: %s while its models are read', async (provider, _, error, counts) => {
  const { known, said } = credentials()
  known.aListFailed(provider, HERE, error())
  expect((await said(provider)) !== undefined).toBe(counts)
  known.aListWasRead(provider, HERE)
  expect(await said(provider)).toBeUndefined()
})

it('a list that loads does not clear what a conversation found; a Check again that starts it does', async () => {
  const { known, said, askProviderForModels } = credentials()
  known.aListFailed('codex', HERE, endedWhileListing())
  known.aProgramDidNotStart('codex', HERE, PRINTED)
  known.aListFailed('codex', HERE, endedWhileListing())
  known.aListWasRead('codex', HERE)
  expect(await said('codex')).toBeDefined()

  const again = async () =>
    (await known.versionsAfterTrying({ provider: 'codex', connectionId: HERE })).codex.didNotStart
  askProviderForModels.mockResolvedValueOnce({ ok: false, reason: 'refused', detail: 'fictional' })
  expect(await again()).toBeDefined()
  askProviderForModels.mockResolvedValueOnce({ ok: true, models: [] })
  expect(await again()).toBeUndefined()
  expect(askProviderForModels.mock.calls).toEqual([
    ['codex', HERE],
    ['codex', HERE],
  ])
})

it("Check again asks nothing of a provider whose list doesn't start its program", async () => {
  const { known, said, askProviderForModels } = credentials()
  known.aProgramDidNotStart('opencode', HERE, PRINTED)
  await known.versionsAfterTrying({ provider: 'opencode', connectionId: HERE })
  expect(askProviderForModels).not.toHaveBeenCalled()
  expect(await said('opencode')).toBeDefined()
})

describe('which failed starts say it of the provider', () => {
  let root: string
  let gate: ResumeGate
  let host: RuntimeHost

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'brobot2-1771-'))
    gate = anOpenGate()
    let counter = 0
    const sessions = new FakeProviderSessions()
    host = new RuntimeHost({
      store: NULL_SESSION_STORE,
      ...fixtureHostPaths(() => root),
      ...fixtureLaunches(() => root),
      createRuntime: (provider: Provider) => new ProviderDouble(provider, [], sessions, gate),
      providerVersions: async () =>
        providerRecord(() => ({ version: '1.2.3', program: {} }) as ProviderVersion),
      newSessionId: () => `sess_${++counter}`,
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await host.closeAll()
    rmSync(root, { recursive: true, force: true })
  })

  const cwd = () => {
    const folder = join(root, 'work')
    mkdirSync(folder, { recursive: true })
    return folder
  }
  const start = () =>
    host.createSession(
      { provider: 'codex', profileId: 'writer', approvalMode: 'auto', cwd: cwd() },
      new RecordingSink('webContents:1'),
    )
  const said = async () => (await host.providerVersions()).codex.didNotStart
  const programEnds = () =>
    new StartFailed('the program exited', { printed: PRINTED, programEnded: true })

  it('a program that ends says it, stops no later start, and the next that works clears it', async () => {
    gate.startFails = programEnds
    await expect(start()).rejects.toThrow()
    expect(await said()).toMatchObject({ printed: PRINTED })
    await expect(start()).rejects.toThrow()

    gate.startFails = undefined
    await expect(start()).resolves.toMatchObject({ provider: 'codex' })
    await expect.poll(said).toBeUndefined()
  })

  it('another conversation that closes does not clear it', async () => {
    const running = await start()
    gate.startFails = programEnds
    await expect(start()).rejects.toThrow()
    await host.close(running.sessionId, { ownerId: 'webContents:1' })
    expect(await said()).toBeDefined()
  })

  it('Check again starts the program, whatever list is in hand, and says what it did', async () => {
    let fails = false
    vi.spyOn(ProviderDouble.prototype, 'listModels').mockImplementation(async () => {
      if (fails) throw programEnds()
      return [{ id: 'fictional-model', label: 'Fictional model' }]
    })
    const list = async () => (await host.modelList('codex')).models.map((model) => model.id)
    const connectionId = host.providerConnections().find((one) => one.provider === 'codex')!.id
    const again = async () =>
      (await host.versionsAfterTrying({ provider: 'codex', connectionId })).codex.didNotStart
    expect(await said()).toBeUndefined()
    expect(await list()).toEqual(['fictional-model'])

    fails = true
    expect(await again()).toMatchObject({ printed: PRINTED })
    expect(await list()).toEqual(['fictional-model'])
    fails = false
    expect(await again()).toBeUndefined()
  })

  const ref = { provider: 'codex' as const, sessionId: 'gone', cwd: '/fictional', rotation: 0 }
  it.each<[string, () => Error]>([
    ['its folder is missing', () => new FolderNotThere('no such folder')],
    ['its session file is missing', () => new ResumeError(ref, 'gone', { noSuchSession: true })],
    ['its key is refused', () => new AuthUnavailableError('codex', 'the key was refused')],
    [
      'its model is refused',
      () => new StartRefused('codex', 'thread/start', 'No such model.', { cause: undefined }),
    ],
    ['its answer cannot be used', () => new StartFailed('codex returned an invalid thread ref')],
  ])('a conversation that cannot start because %s says nothing of the provider', async (_, why) => {
    gate.startFails = why
    await expect(start()).rejects.toThrow()
    expect(await said()).toBeUndefined()
  })
})
