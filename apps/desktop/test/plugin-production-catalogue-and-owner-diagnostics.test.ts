import { captureLog } from './lib/log-file'
import { setup, seams, settingsCall } from './plugin-production-fixtures'
import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { GlobalPluginState } from '../src/main/plugins/state/store'
import * as committed from '../src/main/plugins/state/observe-committed'
import { repoListFor } from './plugin-repo-list-fixtures'
import { PLUGIN_LIST_URL, PLUGIN_LIST_V2_URL } from '../src/main/plugins/catalogue/download'
import { readPluginInstructions } from '../src/main/plugins/instructions'
import {
  PluginSupervisorAttachment,
  PluginWorkspaceLease,
} from '../src/main/plugins/supervisor/client'
import { SupervisorStorage } from '../src/main/plugins/supervisor/storage'
import {
  OWNER_WIRE,
  PluginSupervisorError,
  type OwnerRecord,
} from '../src/main/plugins/supervisor/protocol'

/**
 * Production Plugins gate: what the Settings list shows beside or without the compatible catalogue,
 * and what owner diagnostics are told. Split from `plugin-production.test.ts` with every test name
 * unchanged.
 */

type Options = Awaited<ReturnType<typeof setup>>['options']

it.skipIf(process.platform === 'win32')(
  'offline page opening keeps Running and its correlated Configure route',
  async () => {
    const f = await setup()
    f.peer.catalogue.mockResolvedValue([
      { id: f.pkg.release.id, name: 'Fictional bakery', installed: true, state: 'Running' },
    ])
    f.controller.start(f.options)
    expect(await f.controller.ready!()).toBe(true)
    await f.controller.catalogue(true) // First Settings list uses the verified startup source.
    f.fetch.mockRejectedValue(new Error('fictional offline transport'))
    expect(await settingsCall(f.controller)({ kind: 'list' })).toMatchObject({
      ok: true,
      refreshFailed: true,
      cards: [{ installed: true, state: 'Running' }],
    })
    const screen = { fictional: true }
    f.peer.screen.mockResolvedValue(screen)
    expect(await f.controller.screen(f.pkg.release.id)).toBe(screen)
    expect(f.peer.screen).toHaveBeenCalledWith(f.pkg.release.id)
    expect(f.peer.install).not.toHaveBeenCalled()
    expect(f.peer.uninstall).not.toHaveBeenCalled()
  },
)
it.skipIf(process.platform === 'win32')(
  'a legacy owner keeps its correlated list without refresh or Update when the local catalogue advances',
  async () => {
    const f = await setup()
    Reflect.deleteProperty(f.peer, 'refreshCatalogue')
    f.peer.catalogue.mockResolvedValue([
      { id: 'whatsapp', name: 'WhatsApp', installed: true, state: 'Running' },
    ])
    f.controller.start(f.options)
    expect(await f.controller.ready!()).toBe(true)
    const fetches = f.fetch.mock.calls.length
    expect(await f.controller.catalogue(true)).toEqual([
      {
        id: 'whatsapp',
        name: 'WhatsApp',
        installed: true,
        state: 'Running',
        updatesUnavailable: true,
      },
    ])
    const [card] = await f.controller.catalogue()
    expect(card).not.toHaveProperty('updateVersion')
    expect(f.fetch).toHaveBeenCalledTimes(fetches)
    expect(f.controller.refreshFailed!()).toBe(false)
  },
)

it.skipIf(process.platform === 'win32')(
  'an ambiguous refresh reply still uses the correlated owner cards when its list advanced',
  async () => {
    const f = await setup()
    f.controller.start(f.options)
    expect(await f.controller.ready!()).toBe(true)
    await f.controller.catalogue(true) // First Settings list uses the verified startup source.
    f.peer.refreshCatalogue.mockRejectedValueOnce(new Error('fictional lost refresh reply'))
    f.peer.catalogue.mockResolvedValue([
      { id: 'whatsapp', name: 'WhatsApp', installed: true, state: 'Running' },
    ])
    expect(await f.controller.catalogue(true)).toMatchObject([
      { id: 'whatsapp', installed: true, state: 'Running' },
    ])
    expect(f.controller.refreshFailed!()).toBe(true)
  },
)

it.skipIf(process.platform === 'win32')(
  'a legacy unavailable card still cannot turn an unadmitted false bit into Install',
  async () => {
    const f = await setup()
    Reflect.deleteProperty(f.peer, 'refreshCatalogue')
    f.controller.start(f.options)
    expect(await f.controller.ready!()).toBe(true)
    vi.spyOn(committed, 'observeInstallations').mockResolvedValue({
      installed: ['whatsapp'],
      pending: null,
    })
    f.peer.catalogue.mockResolvedValue([
      { id: 'whatsapp', name: 'WhatsApp', installed: false, state: 'Unavailable' },
    ])
    expect(await f.controller.catalogue(true)).toMatchObject([
      {
        id: 'whatsapp',
        installed: true,
        state: 'Unavailable',
        unavailableReason: undefined,
      },
    ])
  },
)

// Catalogue compatibility must not revoke management of an correlated installation.
describe.skipIf(process.platform === 'win32')(
  'installed plugins outside the compatible catalogue',
  () => {
    it.each(['0.0.0', '0.1.6', '1.0.0'])(
      'keeps Configure and uninstall when no v2 release admits app %s',
      async (appVersion) => {
        const f = await setup()
        const legacy = repoListFor(f.pkg.release)
        const future = {
          format: 2,
          entries: legacy.entries.map((entry) => ({
            ...entry,
            authors: ['brocrew'],
            minAppVersion: '2.0.0',
          })),
        }
        f.fetch.mockImplementation(async (url) => {
          expect([PLUGIN_LIST_URL, PLUGIN_LIST_V2_URL]).toContain(String(url))
          return new Response(JSON.stringify(String(url) === PLUGIN_LIST_V2_URL ? future : legacy))
        })
        Object.assign(f.supervisor, { supports: () => true })
        f.peer.catalogue.mockResolvedValue([
          {
            id: f.pkg.release.id,
            name: 'Fictional Cedar',
            installed: true,
            installedVersion: f.pkg.release.version,
            state: 'Running',
            updateVersion: '2.0.0',
          },
        ])
        f.peer.screen.mockResolvedValue({ fictional: 'configuration' })
        const ownerUpdate = vi.fn(async () => {})
        Object.assign(f.peer, { update: ownerUpdate })
        f.controller.start({ ...f.options, appVersion })
        await f.controller.ready!()
        const cards = await f.controller.catalogue(true)
        expect(cards).toMatchObject([
          {
            id: f.pkg.release.id,
            installed: true,
            installedVersion: f.pkg.release.version,
            state: 'Running',
            updatesUnavailable: true,
          },
        ])
        expect(cards[0]).not.toHaveProperty('updateVersion')
        expect(await f.controller.screen(f.pkg.release.id)).toEqual({ fictional: 'configuration' })
        await expect(f.controller.install(f.pkg.release.id)).rejects.toThrow()
        await expect(f.controller.update!(f.pkg.release.id)).rejects.toThrow()
        expect(f.peer.install).not.toHaveBeenCalled()
        await f.controller.uninstall(f.pkg.release.id)
        expect(f.peer.uninstall).toHaveBeenCalledOnce()
      },
    )
    it('does not turn a future-only catalogue into available installation cards', async () => {
      const f = await setup()
      const legacy = repoListFor(f.pkg.release)
      f.fetch.mockImplementation(
        async (url) =>
          new Response(
            JSON.stringify(
              String(url) === PLUGIN_LIST_V2_URL
                ? {
                    format: 2,
                    entries: legacy.entries.map((entry) => ({
                      ...entry,
                      authors: ['brocrew'],
                      minAppVersion: '2.0.0',
                    })),
                  }
                : legacy,
            ),
          ),
      )
      Object.assign(f.supervisor, { supports: () => true })
      f.peer.catalogue.mockResolvedValue([])
      f.controller.start(f.options)
      await f.controller.ready!()
      expect(await f.controller.catalogue(true)).toEqual([])
      expect(f.peer.install).not.toHaveBeenCalled()
      expect(f.peer.screen).not.toHaveBeenCalled()
    })
    it('refuses an unexpected uninstalled owner card instead of offering it', async () => {
      const f = await setup()
      f.peer.catalogue.mockResolvedValue([
        { id: 'fictional-cedar', name: 'Fictional Cedar', installed: false, state: 'Available' },
      ])
      f.controller.start(f.options)
      await f.controller.ready!()
      const cards = await f.controller.catalogue()
      expect(cards.some((card) => card.id === 'fictional-cedar')).toBe(false)
      expect(cards.every((card) => card.state === 'Unavailable')).toBe(true)
    })
  },
)

it.skipIf(process.platform === 'win32')(
  'an unavailable compatible card retains its catalogue display name',
  async () => {
    const f = await setup()
    f.fetch.mockImplementation(
      async () => new Response(JSON.stringify(repoListFor(f.pkg.release, 'Fictional Cedar'))),
    )
    f.peer.catalogue.mockResolvedValue([
      { id: f.pkg.release.id, name: f.pkg.release.id, installed: false, state: 'Unavailable' },
    ])
    f.controller.start(f.options)
    await f.controller.ready!()
    expect(await f.controller.catalogue()).toMatchObject([
      { id: f.pkg.release.id, name: 'Fictional Cedar', state: 'Unavailable' },
    ])
  },
)
it.skipIf(process.platform === 'win32')(
  'an existing empty installation store does not start an owner for an empty offer list',
  async () => {
    const f = await setup()
    await mkdir(f.options.root, { mode: 0o700 })
    const state = GlobalPluginState.create({
      root: join(f.options.root, 'state'),
      workspaceRoots: [f.options.workspaceRoot],
    })
    state.close()
    f.fetch.mockImplementation(
      async () => new Response(JSON.stringify({ ...repoListFor(f.pkg.release), entries: [] })),
    )
    f.controller.start(f.options)
    await f.controller.ready!()
    expect(f.supervisor.start).not.toHaveBeenCalled()
    expect(seams.connect).not.toHaveBeenCalled()
    expect(readPluginInstructions(f.controller)).toEqual([])
    await expect(f.controller.install('fictional-cedar')).rejects.toThrow()
    expect(f.peer.install).not.toHaveBeenCalled()
  },
)

it.skipIf(process.platform === 'win32')(
  'an installed card with an admitted release has no unavailable-update reason',
  async () => {
    const f = await setup()
    f.peer.catalogue.mockResolvedValue([
      { id: f.pkg.release.id, name: 'Fictional Cedar', installed: true, state: 'Running' },
    ])
    f.controller.start(f.options)
    await f.controller.ready!()
    const [card] = await f.controller.catalogue()
    expect(card).toMatchObject({ installed: true, state: 'Running' })
    expect(card).not.toHaveProperty('updatesUnavailable')
  },
)

async function busyOwner(options: Options, diagnostic?: Record<string, string>) {
  const { createServer } = await import('node:net')
  const { pack, unpack, secret } = await import('../src/main/plugins/supervisor/protocol')
  const storage = new SupervisorStorage(options.root, [options.workspaceRoot], true)
  const record: OwnerRecord = {
    version: 1,
    epoch: randomUUID(),
    phase: 'accepting',
    wire: OWNER_WIRE,
  }
  storage.write(record)
  const correlated = vi.fn()
  const server = createServer((socket) => {
    const challenge = secret()
    socket.write(JSON.stringify({ challenge }) + '\n')
    socket.once('data', (packet) => {
      const request = unpack(packet.toString().trim()) as {
        epoch: string
        nonce: string
        challenge: string
        command: { kind: string }
      }
      if (diagnostic) {
        expect(request.epoch).toBe(record.epoch)
        expect(request.challenge).toBe(challenge)
        expect(request.command.kind).toBe('hello')
        correlated()
      }
      socket.end(
        pack({
          ok: false,
          nonce: request.nonce,
          epoch: record.epoch,
          code: 'busy',
          ...(diagnostic ? { diagnostic } : {}),
        }),
      )
    })
  })
  await new Promise<void>((resolve) => server.listen(storage.endpoint(record), resolve))
  return { storage, server, correlated }
}

it('refuses restart projection from an correlated inconsistent Hello diagnostic', async () => {
  const f = await setup()
  const { storage, server, correlated } = await busyOwner(f.options, {
    phase: 'blocked',
    stage: 'recovery',
    probe: 'no-answer',
    reason: 'restart-required',
  })
  const supervisor = new PluginSupervisorAttachment()
  try {
    f.controller.start({ ...f.options, supervisor })
    await f.controller.ready!()
    const cards = await f.controller.catalogue()
    expect(storage.read()?.phase).toBe('accepting')
    expect(correlated).toHaveBeenCalled()
    expect((supervisor.lastStartError as PluginSupervisorError).code).toBe('busy')
    expect(cards[0]?.unavailableReason).not.toBe('restart-required')
  } finally {
    await f.controller.close()
    await supervisor.quit()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    storage.close()
  }
}, 15000)

it('resets correlated busy continuity when the root inode changes but its supervisor directory survives', async () => {
  const { rename } = await import('node:fs/promises')
  const f = await setup()
  const { storage, server } = await busyOwner(f.options)
  try {
    const options = { ...f.options, generation: randomUUID() }
    const first = await PluginWorkspaceLease.attach(options).catch((e) => e)
    expect(first.diagnostic).toMatchObject({ phase: 'accepting', probe: 'live' })
    storage.close()
    const oldRoot = f.options.root + '-old'
    await rename(f.options.root, oldRoot)
    await mkdir(f.options.root, { mode: 0o700 })
    await rename(join(oldRoot, 'supervisor'), join(f.options.root, 'supervisor'))

    const second = await PluginWorkspaceLease.attach(options).catch((e) => e)
    expect(second.diagnostic).toMatchObject({ phase: 'accepting', probe: 'live' })
    expect(second.ownerIdentity).toBeTruthy()
    expect(second.ownerIdentity).not.toBe(first.ownerIdentity)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    storage.close()
  }
}, 15000)

it('catalogue composition reports missing admitted cards at its own stage', async () => {
  const f = await setup()
  const captured = await captureLog()
  f.peer.catalogue.mockResolvedValue([])
  f.controller.start(f.options)
  await f.controller.ready!()
  await vi.waitFor(async () => expect(await captured.text()).toContain('stage=composition'))
  expect(await captured.text()).toContain('origin=catalogue-composition cause=invalid-reply')
  await captured.close()
})

it('catalogue diagnostics retain existing busy classification', async () => {
  const f = await setup()
  const captured = await captureLog()
  f.peer.catalogue.mockRejectedValue(new PluginSupervisorError('busy'))
  f.controller.start(f.options)
  await f.controller.ready!()
  expect(await f.controller.catalogue()).toMatchObject([{ unavailableReason: 'cleanup-pending' }])
  await vi.waitFor(async () => expect(await captured.text()).toContain('stage=rpc'))
  await captured.close()
})

it.skipIf(process.platform === 'win32')(
  'keeps a plugin server failure on its Settings card',
  async () => {
    const f = await setup()
    f.controller.start(f.options)
    expect(await f.controller.ready!()).toBe(true)
    const diagnostic = {
      exitCode: 23,
      signal: null,
      stderr: 'Error: rejected /fictional/plugin/auth.json',
    }
    f.peer.catalogue.mockResolvedValue([
      {
        id: f.pkg.release.id,
        name: f.pkg.release.id,
        installed: true,
        state: 'Unavailable',
        unavailableReason: 'plugin-start',
        startupDiagnostic: diagnostic,
      },
    ])
    expect(await f.controller.catalogue(true)).toMatchObject([
      { id: f.pkg.release.id, unavailableReason: 'plugin-start', startupDiagnostic: diagnostic },
    ])
  },
)

it.skipIf(process.platform === 'win32')(
  'reports operation pending only when local pending evidence names that plugin',
  async () => {
    const f = await setup()
    f.controller.start(f.options)
    expect(await f.controller.ready!()).toBe(true)
    vi.spyOn(committed, 'observeInstallations').mockResolvedValue({
      installed: [f.pkg.release.id],
      pending: f.pkg.release.id,
    })
    f.peer.catalogue.mockResolvedValue([
      { id: f.pkg.release.id, name: f.pkg.release.id, installed: true, state: 'Unavailable' },
    ])
    expect(await f.controller.catalogue(true)).toMatchObject([
      { id: f.pkg.release.id, unavailableReason: 'operation-pending' },
    ])
  },
)
