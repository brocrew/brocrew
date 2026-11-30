import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFile, mkdir, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import {
  fixture,
  projection,
  cleanupLifecycleFixtures,
  reopenLifecycleFixture,
} from './plugin-lifecycle-fixtures'
import { packageFixture, catalogueBytes } from './plugin-package-fixtures'
import { PluginLifecycleController } from '../src/main/plugins/lifecycle/controller'
import { servePersonPluginControl } from '../src/main/plugins/lifecycle/person-control'
import { connectPluginSettings } from '../src/main/plugins/lifecycle/settings-client'
import { pluginSha256 } from '../src/main/plugins/package-digests'
import { GlobalPluginState as ParentState } from './fixtures/plugin-update-parent/state-store'
import { PluginLifecycleController as ParentController } from './fixtures/plugin-update-parent/lifecycle-controller'
import { servePersonPluginControl as parentServer } from './fixtures/plugin-update-parent/lifecycle-person-control'
import { connectPluginSettings as parentClient } from './fixtures/plugin-update-parent/lifecycle-settings-client'
import { diskBytes } from './helpers/plugin-disk-bytes'

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('No network in the fictional compatibility control')
    }),
  )
})
afterEach(async () => {
  await cleanupLifecycleFixtures()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
function exitable(f: Awaited<ReturnType<typeof fixture>>) {
  const start = f.opts.runtime.start
  f.opts.runtime.start = async (spec) => {
    const run = await start(spec)
    let finish!: () => void
    const exited = new Promise<void>((resolve) => {
      finish = resolve
    })
    return {
      ...run,
      exited,
      async stop() {
        await run.stop()
        finish()
      },
    }
  }
}
async function prepared() {
  const f = await fixture({}, 'whatsapp')
  exitable(f)
  const next = packageFixture({ manifest: { ...f.pkg.manifest, version: '1.0.3' } })
  f.opts.download = async (release) =>
    release.version === next.release.version ? next.archive : f.pkg.archive
  f.opts.refreshCatalogue = async () => ({
    catalogue: { bytes: next.bytes },
    names: f.opts.names,
  })
  await f.controller.install(f.handle, 'whatsapp')
  const data = join(f.root, 'data', 'whatsapp')
  await mkdir(data, { recursive: true })
  await writeFile(join(data, 'login'), 'fictional-paired-phone')
  await f.controller.refreshCatalogue(pluginSha256(next.bytes))
  return { ...f, next, data }
}
const clientOptions = (f: Awaited<ReturnType<typeof fixture>>, path: string) => ({
  path,
  personKey: 'a'.repeat(64),
  root: f.root,
  target: f.opts.target,
  catalogue: { bytes: f.pkg.bytes },
  projection: projection().sink,
  propose() {},
})
describe.skipIf(process.platform === 'win32')(
  'mixed-version plugin owners on fictional roots',
  () => {
    it.each(['install', 'update'] as const)(
      'keeps raw %s refused with a historical v2 legacy-row vault',
      async (action) => {
        const f = await fixture({}, 'chrome', {}, { journal: true })
        exitable(f)
        // The historical owner is an older copy with its own store over the same journal, which
        // the new owner then migrates.
        f.state.close()
        const older = ParentState.open({
          root: join(f.root, 'state'),
          workspaceRoots: [f.workspace],
        })
        const historical = await ParentController.open({
          ...f.opts,
          state: older,
          catalogue: catalogueBytes({ format: 2, entries: [{ ...f.pkg.release, legacy: true }] }),
        } as never)
        await historical.install(await historical.attach(projection().sink), 'chrome')
        await historical.drain()
        older.close()
        const state = reopenLifecycleFixture(f)
        const next = packageFixture({ manifest: { ...f.pkg.manifest, version: '1.0.3' } })
        const download = vi.fn(async () => next.archive)
        const controller = await PluginLifecycleController.open({
          ...f.opts,
          state,
          catalogue: catalogueBytes({ format: 2, entries: [{ ...next.release, legacy: true }] }),
          download,
        })
        try {
          const handle = await controller.attach(projection().sink)
          const before = {
            state: structuredClone(state.inspect()),
            tree: await diskBytes(f.root),
            events: [...f.events],
            starts: f.starts(),
            downloads: download.mock.calls.length,
          }
          await expect(controller[action](handle, 'chrome')).rejects.toMatchObject({
            code: 'policy-refused',
          })
          expect({
            state: state.inspect(),
            tree: await diskBytes(f.root),
            events: [...f.events],
            starts: f.starts(),
            downloads: download.mock.calls.length,
          }).toEqual(before)
        } finally {
          await controller.drain()
        }
      },
    )
    it('the parent client keeps listing and Configure against a new owner with a newer catalogue', async () => {
      const f = await prepared()
      const bridge = await servePersonPluginControl({
        root: f.root,
        key: 'a'.repeat(64),
        controller: f.controller,
        read: async () => ({}),
      })
      const client = await parentClient(clientOptions(f, bridge.path))
      try {
        expect(await client.catalogue()).toMatchObject([
          { id: 'whatsapp', installed: true, state: 'Running' },
        ])
        expect(Object.keys((await client.catalogue())[0]!).sort()).toEqual([
          'id',
          'installed',
          'name',
          'state',
        ])
        const screen = await client.screen('whatsapp')
        expect(screen.current(screen.binding)).toBe(true)
        expect(screen.verified.manifest.version).toBe(f.pkg.manifest.version)
        await f.controller.update(f.handle, 'whatsapp')
        expect((await client.catalogue())[0]?.state).toBe('Running')
        expect((await client.screen('whatsapp')).verified.manifest.version).toBe('1.0.3')
        expect(await readFile(join(f.data, 'login'), 'utf8')).toBe('fictional-paired-phone')
      } finally {
        await client.close()
        await bridge.close()
        await f.controller.drain()
      }
    })
    it.each([true, false])(
      'the new client lists and configures under the actual parent owner with removal declaration %s without offering unsupported verbs',
      async (declared) => {
        const f = await fixture(
          {},
          'whatsapp',
          declared
            ? {
                removal: { data: 'delete', note: 'Fictional local data is removed.' },
              }
            : {},
          { journal: true },
        )
        exitable(f)
        f.state.close()
        const state = ParentState.open({
          root: join(f.root, 'state'),
          workspaceRoots: [f.workspace],
        })
        const controller = await ParentController.open({ ...f.opts, state } as never)
        const handle = await controller.attach(projection().sink)
        await controller.install(handle, 'whatsapp')
        const bridge = await parentServer({
          root: f.root,
          key: 'a'.repeat(64),
          controller,
          read: async () => ({}),
        })
        // The window's list can have advanced while the older owner retains its admitted list.
        const next = packageFixture({ manifest: { ...f.pkg.manifest, version: '1.0.3' } })
        const client = await connectPluginSettings({
          ...clientOptions(f, bridge.path),
          catalogue: { bytes: next.bytes },
        })
        try {
          expect(client.refreshCatalogue).toBeUndefined()
          expect(client.update).toBeUndefined()
          if (declared) {
            expect(await client.catalogue()).toMatchObject([
              { installed: true, state: 'Running', uninstallDeletesData: true },
            ])
          } else {
            const cards = await client.catalogue()
            expect(cards).toMatchObject([
              { installed: true, state: 'Running', uninstallDeletesData: false },
            ])
            expect(cards[0]?.uninstallNote).toBeUndefined()
          }
          const screen = await client.screen('whatsapp')
          expect(screen.current(screen.binding)).toBe(true)
          expect(screen.verified.manifest.version).toBe(f.pkg.manifest.version)
          expect(state.inspect().pending).toBeNull()
        } finally {
          await client.close()
          await bridge.close()
          await controller.drain()
          state.close()
        }
      },
    )
    it.each([
      'staged',
      'prepared',
      'prepared-missing',
      'ready',
      'activated',
      'complete',
      'replacement-unready',
    ] as const)(
      'the parent owner refuses the new state without recovery effects after %s, and the new owner recovers',
      async (boundary) => {
        const f = await prepared()
        const operationId = '00000000-0000-4000-8000-000000000001'
        f.opts.fault = (point) => {
          if (point === (boundary === 'prepared-missing' ? 'prepared' : boundary))
            throw new Error('fictional interruption')
        }
        // The replacement never becomes ready during the update, which goes back to the old release.
        let unready = boundary === 'replacement-unready'
        const launch = f.opts.runtime.start
        f.opts.runtime.start = async (spec) => {
          const run = await launch(spec)
          if (!unready || spec.package.manifest.version !== '1.0.3') return run
          unready = false
          return { ...run, ready: () => Promise.reject(new Error('fictional readiness timeout')) }
        }
        await f.controller.update(f.handle, 'whatsapp', operationId).catch(() => {})
        if (boundary === 'prepared-missing')
          await unlink(join(f.root, 'lifecycle-effects', operationId + '.json'))
        await f.controller.drain()
        f.state.close()
        const before = await diskBytes(f.root)
        const start = vi.fn(f.opts.runtime.start),
          removeData = vi.fn(),
          removeCode = vi.fn()
        const attempt = async () => {
          const state = ParentState.open({
            root: join(f.root, 'state'),
            workspaceRoots: [f.workspace],
          })
          try {
            const parent = await ParentController.open({
              ...f.opts,
              state,
              catalogue: { bytes: f.pkg.bytes },
              runtime: { ...f.opts.runtime, start, removeData, removeCode },
            } as never)
            await parent.attach(projection().sink)
            await parent.drain()
          } finally {
            state.close()
          }
        }
        await expect(attempt()).rejects.toMatchObject({ name: 'PluginStateError' })
        expect(await diskBytes(f.root)).toEqual(before)
        expect(start).not.toHaveBeenCalled()
        expect(fetch).not.toHaveBeenCalled()
        expect(removeData).not.toHaveBeenCalled()
        expect(removeCode).not.toHaveBeenCalled()
        expect(await readFile(join(f.data, 'login'), 'utf8')).toBe('fictional-paired-phone')
        const state = reopenLifecycleFixture(f)
        const current = await PluginLifecycleController.open({ ...f.opts, state, fault: undefined })
        await current.attach(projection().sink)
        expect(state.inspect().pending).toBeNull()
        expect(state.exportActivation().entries[0]?.release.version).toBe(
          boundary === 'staged' || boundary === 'replacement-unready'
            ? f.pkg.manifest.version
            : '1.0.3',
        )
        expect(await readFile(join(f.data, 'login'), 'utf8')).toBe('fictional-paired-phone')
        await current.drain()
      },
    )
  },
)
