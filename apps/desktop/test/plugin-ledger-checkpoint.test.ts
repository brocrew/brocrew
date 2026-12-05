import { afterEach, describe, expect, it, vi } from 'vitest'
import { join } from 'node:path'
import { readdir, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { PluginProfileLedger } from '../src/main/plugins/lifecycle/profile-ledger'
import { PluginProfileLedger as PreviousLedger } from './fixtures/plugin-configuration-parent/profile-ledger'
import { digest } from '../src/main/plugins/node-host-files'
import {
  cleanupLifecycleFixtures,
  fixture,
  fixtureSettingsClient,
} from './plugin-lifecycle-fixtures'

const fault = vi.hoisted(() => ({ point: '' }))
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return {
    ...fs,
    async rename(...args: Parameters<typeof fs.rename>) {
      const checkpoint = String(args[1]).endsWith('/checkpoint.json')
      if (checkpoint && fault.point === 'before-checkpoint') throw new Error('fictional crash')
      await fs.rename(...args)
      if (checkpoint && fault.point === 'after-checkpoint') throw new Error('fictional crash')
    },
    async unlink(...args: Parameters<typeof fs.unlink>) {
      const tail = /\/intents\/\d{16}\.json$/.test(String(args[0]))
      if (tail && fault.point === 'before-tail-delete') throw new Error('fictional crash')
      await fs.unlink(...args)
      if (tail && fault.point === 'after-tail-delete') throw new Error('fictional crash')
    },
  }
})

const closers: Array<() => Promise<unknown>> = []
afterEach(async () => {
  fault.point = ''
  for (const close of closers.splice(0).reverse()) await close()
  vi.unstubAllGlobals()
  await cleanupLifecycleFixtures()
})
const id = '11111111-1111-4111-a111-111111111114'
const proposal = { action: 'create-profile', profile: 'fern' }
const paths = (root: string, installId = id) => {
  const directory = join(root, 'profile-apply', digest(Buffer.from(installId)))
  return { directory, intents: join(directory, 'intents') }
}

/** The history the previous ledger left after `last` revisions, written straight to disk. */
async function legacyHistory(root: string, installId: string, last: number) {
  const { intents } = paths(root, installId)
  await new PreviousLedger(root).reserve(installId, 0, proposal)
  let previous = digest(await readFile(join(intents, '00000001.json')))
  for (let revision = 2; revision <= last; revision++) {
    const bytes = Buffer.from(
      JSON.stringify({ format: 1, installId, revision, previous, proposal }),
    )
    await writeFile(join(intents, String(revision).padStart(8, '0') + '.json'), bytes, {
      mode: 0o400,
    })
    previous = digest(bytes)
  }
  const floor = join(root, 'profile-apply', installId + '.floor')
  await unlink(floor)
  await writeFile(floor, String(last), { mode: 0o400 })
}

async function upgradedFixture(root: string, installId = id) {
  const ledger = new PluginProfileLedger(root)
  await new PreviousLedger(root).reserve(installId, 0, proposal)
  const bytes = await readFile(join(paths(root, installId).intents, '00000001.json'))
  const floor = join(root, 'profile-apply', installId + '.floor')
  await unlink(floor)
  await writeFile(
    floor,
    JSON.stringify({
      format: 2,
      installId,
      revision: 1,
      previous: digest(bytes),
    }),
    { mode: 0o400 },
  )
  return ledger
}

describe.skipIf(process.platform === 'win32')('bounded durable configuration ledger', () => {
  it.each(['before-checkpoint', 'after-checkpoint', 'before-tail-delete', 'after-tail-delete'])(
    'recovers consumed intents after %s without replay or reset',
    async (point) => {
      const f = await fixture()
      const ledger = await upgradedFixture(f.root)
      for (let revision = 1; revision < 63; revision++) await ledger.reserve(id, revision)
      fault.point = point
      await expect(ledger.reserve(id, 63)).rejects.toThrow()
      fault.point = ''
      const reopened = new PluginProfileLedger(f.root)
      expect(await reopened.revision(id)).toBe(64)
      await expect(reopened.reserve(id, 63)).rejects.toThrow()
      await reopened.reserve(id, 64)
      expect(await reopened.revision(id)).toBe(65)
      expect((await readdir(paths(f.root).intents)).length).toBeLessThanOrEqual(64)
      const checkpoint = JSON.parse(
        await readFile(join(paths(f.root).directory, 'checkpoint.json'), 'utf8'),
      )
      expect(checkpoint).toMatchObject({ format: 2, installId: id, revision: 65 })
      await rm(paths(f.root).directory, { recursive: true })
      await expect(reopened.revision(id)).rejects.toThrow()
    },
  )

  it('consumes a checkpoint after a full legacy history without resetting revision', async () => {
    const f = await fixture()
    const ledger = new PluginProfileLedger(f.root)
    await legacyHistory(f.root, id, 4096)
    const floor = join(f.root, 'profile-apply', id + '.floor')
    expect(await ledger.revision(id)).toBe(4096)
    await expect(new PreviousLedger(f.root).reserve(id, 4096, proposal, 1)).rejects.toThrow()
    await ledger.reserve(id, 4096)
    expect(await ledger.revision(id)).toBe(4097)
    expect((await readdir(paths(f.root).intents)).length).toBeLessThanOrEqual(64)
    expect(JSON.parse(await readFile(floor, 'utf8'))).toMatchObject({ format: 2, revision: 4097 })
    // Slow only under full-suite load (2.35 s alone, up to 31 s loaded), like the cases below.
  }, 360_000)

  it.each(['chrome', 'whatsapp'])(
    'keeps %s person applies available beyond the old lifetime ceiling',
    async (plugin) => {
      const f = await fixture({}, plugin)
      await f.controller.install(f.handle, plugin)
      const active = f.state.exportActivation().entries[0]!
      const client = await fixtureSettingsClient(f, closers, async () => ({
        profiles: [],
        tabs: [],
      }))
      const screen = await client.screen(plugin)
      // Apply for real only across the ceiling; the revisions before it are only history.
      const history = 4000
      await legacyHistory(f.root, active.installId, history)
      const applies = 4100 - history + 1
      const fetch = vi.fn(async () => Response.json({ applied: true }))
      vi.stubGlobal('fetch', fetch)
      const change =
        plugin === 'chrome'
          ? { action: 'set-enabled', profile: 'fern', enabled: true }
          : { action: 'set-prefix', enabled: false }
      const signal = new AbortController().signal
      for (let revision = history; revision <= 4100; revision++) {
        await screen.peer.proposeConfig(change, revision, screen.binding, signal)
        if (revision % 64 === 0)
          expect(
            (await readdir(paths(f.root, active.installId).intents)).length,
          ).toBeLessThanOrEqual(64)
      }
      expect(fetch).toHaveBeenCalledTimes(applies)
      expect(await screen.peer.read({}, 0, screen.binding, signal)).toMatchObject({
        configRevision: 4101,
      })
      expect((await readdir(paths(f.root, active.installId).intents)).length).toBeLessThanOrEqual(
        64,
      )
      await expect(
        screen.peer.proposeConfig(change, 4100, screen.binding, signal),
      ).rejects.toThrow()
      fetch.mockRejectedValueOnce(new Error('fictional ambiguous reply'))
      await expect(
        screen.peer.proposeConfig(change, 4101, screen.binding, signal),
      ).rejects.toThrow()
      for (let i = 0; i < 3; i++)
        expect(await screen.peer.read({}, 0, screen.binding, signal)).toMatchObject({
          configRevision: 4102,
        })
      expect(fetch).toHaveBeenCalledTimes(applies + 1)
      await expect(
        screen.peer.proposeConfig(change, 4101, screen.binding, signal),
      ).rejects.toThrow()
      expect(fetch).toHaveBeenCalledTimes(applies + 1)
    },
    360_000,
  )
})
