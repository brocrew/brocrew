import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { downloadPluginBytes } from '../src/main/plugins/catalogue/download'
import {
  loadRepoPluginList,
  savedRepoPluginList,
} from '../src/main/plugins/catalogue/repo-list'

const sha = (bytes: string) => createHash('sha256').update(bytes).digest('hex')
const entry = (id: string, version: string, url: string, file = 'package') => ({
  id,
  name: id,
  description: 'Made up.',
  version,
  authors: ['fictional'],
  minAppVersion: '0.2.20',
  sourceCommit: 'a'.repeat(40),
  targets: [
    {
      os: 'darwin',
      cpu: 'arm64',
      url,
      sha256: sha(file),
      bytes: file.length,
      compression: 'tar',
      manifestSha256: 'b'.repeat(64),
    },
  ],
})
const root = mkdtempSync(join(tmpdir(), 'fictional private root '))
afterEach(() => {
  vi.unstubAllGlobals()
  rmSync(root, { recursive: true, force: true })
})

it('takes the folder’s entry and file for its plugin, and leaves every other one', async () => {
  const published = {
    format: 2,
    entries: [
      entry('speaker', '0.1.5', 'https://example.test/speaker.tar'),
      entry('other', '1.0.0', 'https://example.test/other.tar'),
    ],
  }
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(published)))
  const load = () =>
    loadRepoPluginList({ root, target: { os: 'darwin', cpu: 'arm64' }, appVersion: '0.2.96' })
  const versions = (list: Awaited<ReturnType<typeof load>>) =>
    list.releases.map((release) => `${release.id} ${release.version}`).sort()
  expect(versions(await load())).toEqual(['other 1.0.0', 'speaker 0.1.5'])

  const folder = join(root, 'private-plugins')
  mkdirSync(join(folder, 'archives'), { recursive: true })
  writeFileSync(join(folder, 'archives', sha('private package') + '.tar'), 'private package')
  writeFileSync(
    join(folder, 'catalogue.json'),
    JSON.stringify({
      format: 2,
      entries: [entry('speaker', '0.1.7', 'https://unused.test/x', 'private package')],
    }),
  )
  const list = await load()
  expect(versions(list)).toEqual(['other 1.0.0', 'speaker 0.1.7'])
  const own = list.releases.find((release) => release.id === 'speaker')!
  vi.stubGlobal('fetch', async () => {
    throw new Error('Nothing is fetched for it.')
  })
  const read = (sha256: string) =>
    downloadPluginBytes({ url: own.archive.url, maximum: 1000, size: own.archive.size, sha256 })
  expect((await read(own.archive.sha256)).toString()).toBe('private package')
  await expect(read(sha('something else'))).rejects.toMatchObject({ kind: 'integrity' })
})

it('keeps the public list when the folder is wrong, and nothing of the folder once it is gone', async () => {
  const published = {
    format: 2,
    entries: [entry('speaker', '0.1.5', 'https://example.test/speaker.tar')],
  }
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(published)))
  const options = { root, target: { os: 'darwin', cpu: 'arm64' } as const, appVersion: '0.2.96' }
  const offered = async () =>
    (await loadRepoPluginList(options)).releases.map((release) => release.version)
  const folder = join(root, 'private-plugins')
  mkdirSync(folder, { recursive: true })
  for (const wrong of ['not JSON', '{}', JSON.stringify({ format: 2, entries: [{ id: 'x' }] })]) {
    writeFileSync(join(folder, 'catalogue.json'), wrong)
    expect(await offered()).toEqual(['0.1.5'])
  }
  writeFileSync(
    join(folder, 'catalogue.json'),
    JSON.stringify({ format: 2, entries: [entry('speaker', '0.1.7', 'https://unused.test/x')] }),
  )
  expect(await offered()).toEqual(['0.1.7'])
  rmSync(folder, { recursive: true })
  vi.stubGlobal('fetch', async () => {
    throw new Error('Offline.')
  })
  const saved = await savedRepoPluginList(options)
  expect(saved.entries.map((one) => one.version)).toEqual(['0.1.5'])
})
