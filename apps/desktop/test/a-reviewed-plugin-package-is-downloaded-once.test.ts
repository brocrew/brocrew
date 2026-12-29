import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { PluginPackageVault } from '../src/main/plugins/lifecycle/vault'
import { commit, disclosureFixture, review } from './plugin-disclosure-fixtures'
import { cleanupLifecycleFixtures } from './plugin-lifecycle-fixtures'

const closers: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close()
  await cleanupLifecycleFixtures()
})
async function setup(action: 'install' | 'update') {
  const f = await disclosureFixture({ installed: action === 'update' })
  closers.push(f.close)
  f.ownerDownload.mockClear()
  const kept = () => readdir(join(f.f.root, 'package-vault')).catch(() => [])
  return { f, client: await f.connect(), kept }
}
const cases = ['install', 'update'] as const

it.each(cases)('the package of a reviewed %s is downloaded once, by the window', async (action) => {
  const { f, client } = await setup(action)
  const shown = await review(client, action)
  expect(shown.details?.digest).toBe(f.next.release.archive.sha256)
  await commit(client, action, shown.consent)
  expect(f.f.state.inspect().guards[0]?.release).toMatchObject({
    version: '1.0.2',
    archiveSha256: shown.details!.digest,
  })
  expect(f.download).toHaveBeenCalledOnce()
  expect(f.ownerDownload).not.toHaveBeenCalled()
})

it.each(cases)('closing the review of an %s leaves nothing behind', async (action) => {
  const { f, client, kept } = await setup(action)
  const before = await kept()
  const shown = await review(client, action)
  client.cancelPreparations!()
  await expect(commit(client, action, shown.consent)).rejects.toMatchObject({
    code: 'policy-refused',
  })
  expect(await kept()).toEqual(before)
  await commit(client, action, (await review(client, action)).consent)
  expect(f.download).toHaveBeenCalledTimes(2)
  expect(f.ownerDownload).not.toHaveBeenCalled()
})

it('a package the service has already is not downloaded for the review', async () => {
  const { f, client } = await setup('update')
  const vault = new PluginPackageVault(f.f.root, f.f.opts.target)
  await vault.stage(f.next.release, f.next.archive, f.next)
  await commit(client, 'update', (await review(client, 'update')).consent)
  expect(f.f.state.inspect().guards[0]?.release.version).toBe('1.0.2')
  expect(f.download).not.toHaveBeenCalled()
  expect(f.ownerDownload).not.toHaveBeenCalled()
})

it.each(cases)(
  'an %s that brings no package is downloaded once, by the service',
  async (action) => {
    const { f, client } = await setup(action)
    await commit(client, action, await client.prepareMutation!(action, 'chrome'))
    expect(f.f.state.inspect().guards[0]?.release.version).toBe('1.0.2')
    expect(f.ownerDownload).toHaveBeenCalledOnce()
  },
)

it.each(cases)(
  'two apps that confirm the same %s at once leave one good package',
  async (action) => {
    const { f, client, kept } = await setup(action)
    const before = await kept()
    const apps = [client, await f.connect()]
    const reviewed = await Promise.all(apps.map((app) => review(app, action)))
    const pressed = await Promise.allSettled(
      apps.map((app, at) => commit(app, action, reviewed[at]!.consent)),
    )
    expect(pressed.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(f.f.state.inspect().guards[0]).toMatchObject({
      phase: 'active',
      release: { version: '1.0.2' },
    })
    expect(await kept()).toEqual([...before, f.next.release.archive.sha256].sort())
    await new PluginPackageVault(f.f.root, f.f.opts.target).load(f.next.release)
    expect(f.ownerDownload).not.toHaveBeenCalled()
  },
)
