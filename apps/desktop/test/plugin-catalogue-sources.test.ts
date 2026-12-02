import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, realpath, rm, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { localPluginArchive } from '../src/main/plugins/catalogue/local'
import { downloadPluginBytes } from '../src/main/plugins/catalogue/download'
import { pluginSha256 } from '../src/main/plugins/package-digests'
import { packageFixture } from './plugin-package-fixtures'
const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
  vi.unstubAllGlobals()
})
const initial = 'https://github.com/brocrew/brocrew/releases/download/fictional-v1/'
describe('bounded GitHub transport', () => {
  it.each(['release-assets.githubusercontent.com', 'objects.githubusercontent.com'])(
    'follows a brocrew release redirect to %s without credentials',
    async (host) => {
      const fetch = vi
        .fn()
        .mockResolvedValueOnce(
          new Response('', {
            status: 302,
            headers: { location: `https://${host}/fictional?id=public` },
          }),
        )
        .mockResolvedValueOnce(new Response('abc', { headers: { 'content-length': '3' } }))
      expect(
        (await downloadPluginBytes({ url: initial + 'archive.tar', maximum: 3, fetch })).toString(),
      ).toBe('abc')
      expect(fetch).toHaveBeenCalledTimes(2)
      for (const [, init] of fetch.mock.calls)
        expect(init).toMatchObject({
          redirect: 'manual',
          credentials: 'omit',
          headers: { 'Accept-Encoding': 'identity' },
        })
    },
  )
  it('fetches a URL on any host, and follows a redirect to a new host, without credentials', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('', {
          status: 302,
          headers: { location: 'https://mirror.invalid/fictional' },
        }),
      )
      .mockResolvedValueOnce(new Response('abc', { headers: { 'content-length': '3' } }))
    expect(
      (
        await downloadPluginBytes({
          url: 'https://other.invalid/fictional-v1/archive.tar',
          maximum: 3,
          fetch,
        })
      ).toString(),
    ).toBe('abc')
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
      'https://other.invalid/fictional-v1/archive.tar',
      'https://mirror.invalid/fictional',
    ])
    for (const [, init] of fetch.mock.calls) expect(init).toMatchObject({ credentials: 'omit' })
  })
  it('still refuses a body whose size or digest differs from the catalogue', async () => {
    const body = () => new Response('abc', { headers: { 'content-length': '3' } })
    await expect(
      downloadPluginBytes({ url: initial + 'x', maximum: 3, size: 4, fetch: async () => body() }),
    ).rejects.toThrow()
    await expect(
      downloadPluginBytes({
        url: initial + 'x',
        maximum: 3,
        sha256: pluginSha256(Buffer.from('abd')),
        fetch: async () => body(),
      }),
    ).rejects.toThrow()
    expect(
      (
        await downloadPluginBytes({
          url: initial + 'x',
          maximum: 3,
          sha256: pluginSha256(Buffer.from('abc')),
          fetch: async () => body(),
        })
      ).toString(),
    ).toBe('abc')
  })
  it('accepts exactly three release-chain hops', async () => {
    const fetch = vi.fn()
    for (const location of [
      'https://release-assets.githubusercontent.com/fictional',
      'https://objects.githubusercontent.com/fictional',
      initial + 'final.tar',
    ])
      fetch.mockResolvedValueOnce(new Response('', { status: 302, headers: { location } }))
    fetch.mockResolvedValueOnce(new Response('abc'))
    expect((await downloadPluginBytes({ url: initial + 'x', maximum: 3, fetch })).toString()).toBe(
      'abc',
    )
    expect(fetch).toHaveBeenCalledTimes(4)
  })
  it('refuses a fourth redirect and applies one deadline to a stalled body', async () => {
    const fetch = vi.fn(
      async () =>
        new Response('', {
          status: 302,
          headers: { location: 'https://release-assets.githubusercontent.com/next' },
        }),
    )
    await expect(downloadPluginBytes({ url: initial + 'x', maximum: 3, fetch })).rejects.toThrow()
    expect(fetch).toHaveBeenCalledTimes(4)
    const stalled = vi.fn(async () => new Response(new ReadableStream({ start() {}, cancel() {} })))
    await expect(
      downloadPluginBytes({ url: initial + 'x', maximum: 3, milliseconds: 20, fetch: stalled }),
    ).rejects.toThrow()
  })
})
describe.skipIf(process.platform === 'win32')('reviewed local release adapter', () => {
  async function fixture() {
    const parent = await realpath(await mkdtemp('/tmp/fictional-local-release-'))
    roots.push(parent)
    const root = join(parent, 'global'),
      directory = join(parent, 'input')
    await mkdir(root, { mode: 0o700 })
    await mkdir(directory, { mode: 0o700 })
    await mkdir(join(directory, 'archives'), { mode: 0o700 })
    const pkg = packageFixture()
    await writeFile(join(directory, 'catalogue.json'), pkg.bytes, { mode: 0o600 })
    await writeFile(join(directory, 'archives', pkg.release.archive.sha256 + '.tar'), pkg.archive, {
      mode: 0o600,
    })
    const fetch = vi.fn()
    return {
      parent,
      root,
      directory,
      pkg,
      fetch,
    }
  }
  it('resolves a local archive by digest without fetching its URL', async () => {
    const f = await fixture()
    vi.stubGlobal('fetch', f.fetch)
    expect(await localPluginArchive(f.directory, f.pkg.release)).toEqual(f.pkg.archive)
    expect(f.fetch).not.toHaveBeenCalled()
  })
  it('refuses missing local archives without a network fallback', async () => {
    const f = await fixture()
    vi.stubGlobal('fetch', f.fetch)
    await unlink(join(f.directory, 'archives', f.pkg.release.archive.sha256 + '.tar'))
    await expect(localPluginArchive(f.directory, f.pkg.release)).rejects.toThrow()
    expect(f.fetch).not.toHaveBeenCalled()
  })
  it('refuses changed or oversized archive bytes', async () => {
    const f = await fixture()
    const file = join(f.directory, 'archives', f.pkg.release.archive.sha256 + '.tar')
    await writeFile(file, Buffer.alloc(f.pkg.archive.length + 1), { mode: 0o600 })
    await expect(localPluginArchive(f.directory, f.pkg.release)).rejects.toThrow()
    await writeFile(file, Buffer.alloc(f.pkg.archive.length), { mode: 0o600 })
    await expect(localPluginArchive(f.directory, f.pkg.release)).rejects.toThrow()
  })
})
