import { storageManifest } from './helpers/storage-manifest'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { StorageEngine, type StorageRoots } from '../src/main/storage/engine'

/**
 * A conversation that names no folder works in its profile's own home, so Storage's Workspace row
 * counts what is made there, beside an old `brobot-workspace` where one is left, and never counts a
 * provider home's history a second time. Fictional files on a clean data root only.
 */

let scratch = ''
afterEach(async () => {
  if (scratch !== '') await rm(scratch, { recursive: true, force: true })
  scratch = ''
})

async function aCleanDataRoot(): Promise<{ roots: StorageRoots; put: PutFile }> {
  scratch = await mkdtemp(join(tmpdir(), 'brocrew-profile-home-storage-'))
  const data = join(scratch, 'data')
  await mkdir(data)
  const under = (...parts: string[]): string => join(data, ...parts)
  const roots: StorageRoots = {
    data,
    workspace: under('brobot-workspace'),
    providers: under('provider-homes'),
    output: under('worker-output'),
    database: [under('brobot2.sqlite')],
    backups: [under('backups')],
    plugins: null,
    cache: null,
    resources: under('resources'),
  }
  const put: PutFile = async (bytes, ...parts) => {
    await mkdir(dirname(under(...parts)), { recursive: true })
    await writeFile(under(...parts), Buffer.alloc(bytes, 66))
  }
  return { roots, put }
}
type PutFile = (bytes: number, ...parts: string[]) => Promise<void>

const home = (profile: string, ...rest: string[]): string[] => [
  'provider-homes',
  'default',
  profile,
  ...rest,
]

it('counts profile work and known external workspaces once, apart from provider history', async () => {
  const { roots: active, put } = await aCleanDataRoot()
  const external = join(scratch, 'external')
  const alias = join(scratch, 'linked-workspace')
  const roots = {
    ...active,
    workspaceRoots: [external, external, alias],
    workspaceHome: join(scratch, 'BroBot workspaces'),
  }
  await put(11, '..', 'external', 'brobot2.sqlite')
  await put(23, '..', 'external', 'kept')
  await put(13, '..', 'BroBot workspaces', 'Named', 'workspace.json')
  await put(17, '..', 'BroBot workspaces', 'Named', 'kept')
  await put(19, '..', 'BroBot workspaces', 'Unrelated', 'personal')
  await symlink(active.data, alias, process.platform === 'win32' ? 'junction' : 'dir')
  await put(10, ...home('brobot', 'plan.txt'))
  await put(20, ...home('brobot', 'projects', 'site', 'index.html'))
  await put(7, ...home('reviewer', 'notes.md'))
  await put(30, ...home('brobot', 'claude', 'projects', 'one', 'conversation.jsonl'))
  await put(40, ...home('reviewer', 'codex', 'sessions', 'one.jsonl'))
  await put(5, ...home('brobot', 'claude', 'settings.json'))

  const reading = await new StorageEngine(roots).measure()
  const part = (id: string) => reading.parts.find((one) => one.id === id)
  expect(part('workspace')).toMatchObject({ bytes: 37, partial: false })
  expect(part('provider-conversations')).toMatchObject({ bytes: 70, partial: false })
  expect(part('other-app-data')).toMatchObject({ bytes: 5, partial: false })
  expect(part('other-workspaces')).toMatchObject({ bytes: 64, partial: true })
  expect(reading.totalBytes).toBe(176)
  expect(reading.totalBytes - (part('other-workspaces')?.bytes ?? 0)).toBe(112)
  expect(reading.totalBytes).toBe(
    [
      ...(await storageManifest(active.data)),
      ...(await storageManifest(external)),
      ...(await storageManifest(join(roots.workspaceHome, 'Named'))),
    ].reduce((sum, [, bytes]) => sum + bytes, 0),
  )
  expect(
    (await new StorageEngine(roots).children({ part: 'other-workspaces', segments: [] }))
      .totalBytes,
  ).toBe(64)

  const engine = new StorageEngine(roots)
  const top = await engine.children({ part: 'workspace', segments: [] })
  expect(top.entries).toEqual([{ name: 'provider-homes', bytes: 37, isDirectory: true }])
  const brobots = await engine.children({ part: 'workspace', segments: home('brobot') })
  expect(brobots.entries.map((entry) => [entry.name, entry.bytes])).toEqual([
    ['projects', 20],
    ['plan.txt', 10],
  ])
  expect(brobots.totalBytes).toBe(30)
})

it('counts a plugin folder kept once, and says nothing of the homes that link to it', async () => {
  const { roots, put } = await aCleanDataRoot()
  const catalog = ['codex', 'cache', 'remote_plugin_catalog']
  await put(100, ...home('brobot', ...catalog, 'abc.json'))
  await mkdir(join(roots.data, ...home('reviewer', 'codex', 'cache')), { recursive: true })
  await symlink(
    join(roots.data, ...home('brobot', ...catalog)),
    join(roots.data, ...home('reviewer', ...catalog)),
    'junction',
  )

  const reading = await new StorageEngine(roots).measure()

  expect(reading.parts.find((one) => one.id === 'plugins')).toMatchObject({
    bytes: 100,
    partial: false,
  })
  const linked = await new StorageEngine(roots).children({
    part: 'plugins',
    segments: ['provider-homes', 'default', 'reviewer', 'codex', 'cache'],
  })
  expect(linked.error).toBeUndefined()
  expect(linked.partial).toBe(false)
})

it('still counts an old brobot-workspace beside the profile homes', async () => {
  const { roots, put } = await aCleanDataRoot()
  await put(10, ...home('brobot', 'plan.txt'))
  await put(11, 'brobot-workspace', 'left.md')
  const reading = await new StorageEngine(roots).measure()
  expect(reading.parts.find((one) => one.id === 'workspace')?.bytes).toBe(21)
  const top = await new StorageEngine(roots).children({ part: 'workspace', segments: [] })
  expect(top.entries.map((entry) => [entry.name, entry.bytes])).toEqual([
    ['brobot-workspace', 11],
    ['provider-homes', 10],
  ])
})

it('does not count a stray file where a profile folder would be, in either row', async () => {
  const { roots, put } = await aCleanDataRoot()
  await put(10, ...home('brobot', 'plan.txt'))
  await put(4, 'provider-homes', 'default', '.DS_Store')
  await put(3, 'provider-homes', '.DS_Store')
  await put(30, ...home('brobot', 'claude', 'projects', 'one', 'conversation.jsonl'))
  const reading = await new StorageEngine(roots).measure()
  expect(reading.parts.find((one) => one.id === 'workspace')?.bytes).toBe(10)
  expect(reading.parts.find((one) => one.id === 'provider-conversations')?.bytes).toBe(30)
  const homes = await new StorageEngine(roots).children({
    part: 'workspace',
    segments: ['provider-homes', 'default'],
  })
  expect(homes.entries.map((entry) => entry.name)).toEqual(['brobot'])
})

it('keeps the physical depth allowance for a grouped root: 64 real levels still count', async () => {
  const { roots, put } = await aCleanDataRoot()
  const deep = [...Array.from({ length: 63 }, () => 'd'), 'f']
  await put(6, 'brobot-workspace', ...deep)
  await put(9, 'backups', ...deep)
  const reading = await new StorageEngine(roots).measure()
  const part = (id: string) => reading.parts.find((one) => one.id === id)
  expect(part('workspace')).toMatchObject({ bytes: 6, partial: false })
  expect(part('backups')).toMatchObject({ bytes: 9, partial: false })
  // One level more is past the allowance, as it always was.
  await put(5, 'brobot-workspace', 'd', ...deep)
  const deeper = await new StorageEngine(roots).measure()
  expect(deeper.parts.find((one) => one.id === 'workspace')).toMatchObject({
    partial: true,
    error: 'limit',
  })
})

it('leaves every later part its figure when the earlier ones are far past their bound', async () => {
  const { roots: active, put } = await aCleanDataRoot()
  const roots = {
    ...active,
    roaming: join(scratch, 'roaming'),
    workspaceHome: join(scratch, 'BroBot workspaces'),
  }
  await put(7, '..', 'roaming', 'settings', 'kept')
  for (let n = 0; n < 20; n++) await put(1, '..', 'BroBot workspaces', `unrelated-${n}`, 'personal')
  for (let n = 0; n < 60; n++) {
    await put(1, 'brobot-workspace', `big-${n}`)
    await put(1, 'worker-output', `big-${n}`)
    await put(1, ...home('a', 'claude', 'projects', `big-${n}`))
  }
  await put(5, 'resources', 'kept')
  const chooser = Array.from({ length: 160 }, (_, index) => join(scratch, `missing-${index}`))
  for (const expansion of [
    { workspaceHome: roots.workspaceHome },
    { workspaceHome: undefined, workspaceRoots: chooser },
  ]) {
    const reading = await new StorageEngine(
      { ...roots, ...expansion },
      { entries: 100, total: 300, depth: 64 },
    ).measure()
    expect(reading.parts.find((part) => part.id === 'app-resources')?.bytes).toBe(5)
    expect(reading.parts.find((part) => part.id === 'other-app-data')).toMatchObject({
      bytes: 7,
      partial: false,
    })
    expect(reading.parts.find((part) => part.id === 'other-workspaces')).toMatchObject({
      partial: true,
      error: 'limit',
    })
  }
})
