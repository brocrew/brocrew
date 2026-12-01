import { expect, it, vi } from 'vitest'
import { PluginSupervisor } from '../src/main/plugins/supervisor/owner'
import { PluginWorkspaceLease } from '../src/main/plugins/supervisor/client'
import { OWNER_WIRE } from '../src/main/plugins/supervisor/protocol'
import { SupervisorStorage } from '../src/main/plugins/supervisor/storage'
import { interpose } from './helpers/supervisor-interpose'

export function registerSupervisorContinuityTests({
  fixture,
  attach,
  owners,
  renewingWire,
}: {
  fixture: () => { root: string; workspaces: string[] }
  attach: (
    root: string,
    workspaceRoot: string,
    extra?: Partial<Parameters<typeof PluginWorkspaceLease.attach>[0]>,
  ) => Promise<PluginWorkspaceLease>
  owners: PluginSupervisor[]
  renewingWire: typeof OWNER_WIRE
}) {
  it('keeps one owner after the last app leaves, rejoins it, then stops after the idle grace', async () => {
    const { root, workspaces } = fixture()
    let now = 0
    const owner = await PluginSupervisor.start({
      root,
      workspaceRoots: [],
      now: () => now,
      tickEvery: 60_000,
      idleGraceMs: 600_000,
    })
    owners.push(owner)
    const storage = new SupervisorStorage(root, [], false)
    try {
      const first = await attach(root, workspaces[0]!)
      const epoch = storage.read()!.epoch
      expect(await first.close()).toBe(true)
      expect(storage.read()).toMatchObject({ epoch, phase: 'accepting' })
      now = 599_999
      await owner.tick()
      expect(storage.read()).toMatchObject({ epoch, phase: 'accepting' })
      const second = await attach(root, workspaces[0]!)
      expect(storage.read()).toMatchObject({ epoch, phase: 'accepting' })
      now = 600_001
      await owner.tick()
      expect(storage.read()).toMatchObject({ epoch, phase: 'accepting' })
      expect(await second.close()).toBe(true)
      now = 1_200_001
      await owner.tick()
      expect(storage.read()).toMatchObject({ epoch, phase: 'stopped' })
    } finally {
      storage.close()
    }
  })
  it('starts the new service after an older immediate-stop owner quits', async () => {
    const { root, workspaces } = fixture()
    owners.push(await PluginSupervisor.start({ root, workspaceRoots: [] }))
    const old = await attach(root, workspaces[0]!)
    const oldEpoch = old.epoch
    expect(await old.close()).toBe(true)
    const launch = vi.fn(async () => {
      owners.push(await PluginSupervisor.start({ root, workspaceRoots: [], idleGraceMs: 600_000 }))
    })
    const updated = await attach(root, workspaces[1]!, { launch })
    expect(launch).toHaveBeenCalledOnce()
    expect(updated.epoch).not.toBe(oldEpoch)
    expect(await updated.close()).toBe(true)
    const reopened = await attach(root, workspaces[2]!)
    expect(reopened.epoch).toBe(updated.epoch)
  })
  it('replaces an idle incompatible owner before starting a new one', async () => {
    const { root, workspaces } = fixture()
    const old = await PluginSupervisor.start({
      root,
      workspaceRoots: [],
      idleGraceMs: 600_000,
    })
    owners.push(old)
    const storage = new SupervisorStorage(root, [], false)
    const oldEpoch = storage.read()!.epoch
    storage.close()
    const wire = { ...OWNER_WIRE, major: OWNER_WIRE.major + 1 }
    const launch = vi.fn(async () => {
      owners.push(await PluginSupervisor.start({ root, workspaceRoots: [], wire }))
    })
    const current = await attach(root, workspaces[0]!, { wire, launch })
    expect(launch).toHaveBeenCalledOnce()
    expect(current.epoch).not.toBe(oldEpoch)
    expect(await old.closed).toBeUndefined()
  })
  it('hands off when idle expiry races the incompatible stop request', async () => {
    const { root, workspaces } = fixture()
    let now = 0
    const old = await PluginSupervisor.start({
      root,
      workspaceRoots: [],
      now: () => now,
      tickEvery: 60_000,
      idleGraceMs: 600_000,
    })
    owners.push(old)
    const leaving = await attach(root, workspaces[0]!)
    const oldEpoch = leaving.epoch
    expect(await leaving.close()).toBe(true)
    now = 600_000
    const wire = { ...OWNER_WIRE, major: OWNER_WIRE.major + 1 }
    const launch = vi.fn(async () => {
      owners.push(await PluginSupervisor.start({ root, workspaceRoots: [], wire }))
    })
    const joined = await attach(root, workspaces[1]!, { wire, launch })
    expect(joined.epoch).not.toBe(oldEpoch)
    expect(launch).toHaveBeenCalledOnce()
    expect(await old.closed).toBeUndefined()
  })
  it('replaces an incompatible owner only after its last app released and its child exited', async () => {
    const { root, workspaces } = fixture()
    const old = await PluginSupervisor.start({ root, workspaceRoots: [], idleGraceMs: 600_000 })
    owners.push(old)
    const leaving = await attach(root, workspaces[0]!)
    let finished!: () => void
    const stopped = new Promise<void>((resolve) => {
      finished = resolve
    })
    const stop = vi.fn(() => finished())
    old.adopt({
      inProcess: true,
      stop,
      exited: stopped,
      descendantsGone: async () => true,
    })
    const epoch = leaving.epoch
    expect(await leaving.close()).toBe(true)
    const wire = { ...OWNER_WIRE, major: OWNER_WIRE.major + 1 }
    const launch = vi.fn(async () => {
      owners.push(await PluginSupervisor.start({ root, workspaceRoots: [], wire }))
    })
    const current = await attach(root, workspaces[1]!, { wire, launch })
    expect(stop).toHaveBeenCalledOnce()
    expect(launch).toHaveBeenCalledOnce()
    expect(current.epoch).not.toBe(epoch)
  })
  it('lets an older compatible app rejoin during the grace without replacing the owner', async () => {
    const { root, workspaces } = fixture()
    const owner = await PluginSupervisor.start({ root, workspaceRoots: [], idleGraceMs: 600_000 })
    owners.push(owner)
    const first = await attach(root, workspaces[0]!)
    const epoch = first.epoch
    expect(await first.close()).toBe(true)
    const launch = vi.fn(async () => {})
    const older = await attach(root, workspaces[1]!, { wire: renewingWire, launch })
    expect(older.epoch).toBe(epoch)
    expect(launch).not.toHaveBeenCalled()
  })
  it('replaces an idle service required by a fix and lets an older app rejoin it', async () => {
    const { root, workspaces } = fixture()
    owners.push(await PluginSupervisor.start({ root, workspaceRoots: [], idleGraceMs: 600_000 }))
    const first = await attach(root, workspaces[0]!)
    const oldEpoch = first.epoch
    expect(await first.close()).toBe(true)
    const fixFeature = 'service-fix-example'
    const fixedWire = { ...OWNER_WIRE, features: [...OWNER_WIRE.features, fixFeature] }
    const launch = vi.fn(async () => {
      owners.push(
        await PluginSupervisor.start({
          root,
          workspaceRoots: [],
          wire: fixedWire,
          idleGraceMs: 600_000,
        }),
      )
    })
    const updated = await attach(root, workspaces[1]!, {
      wire: fixedWire,
      requiredOwnerFeatures: [fixFeature],
      launch,
    })
    expect(launch).toHaveBeenCalledOnce()
    expect(updated.epoch).not.toBe(oldEpoch)
    expect(await updated.close()).toBe(true)
    const rolledBack = await attach(root, workspaces[2]!, { wire: OWNER_WIRE })
    expect(rolledBack.epoch).toBe(updated.epoch)
  })
  it('checks a required service fix again after a lost hello finds a successor', async () => {
    const { root, workspaces } = fixture()
    const fixFeature = 'service-fix-example'
    const fixedWire = { ...OWNER_WIRE, features: [...OWNER_WIRE.features, fixFeature] }
    const old = await PluginSupervisor.start({ root, workspaceRoots: [], wire: fixedWire })
    owners.push(old)
    const proxy = await interpose(root)
    proxy.plan.lose = 1
    let proxyClosed = false
    const launch = vi.fn(async () => {
      await proxy.close()
      proxyClosed = true
      await old.shutdown()
      owners.push(await PluginSupervisor.start({ root, workspaceRoots: [] }))
    })
    try {
      await expect(
        attach(root, workspaces[0]!, {
          wire: fixedWire,
          requiredOwnerFeatures: [fixFeature],
          launch,
        }),
      ).rejects.toMatchObject({ code: 'incompatible' })
      expect(launch).toHaveBeenCalledOnce()
    } finally {
      if (!proxyClosed) await proxy.close()
    }
  })
  it('keeps an incompatible owner while another BroCrew is attached', async () => {
    const { root, workspaces } = fixture()
    owners.push(await PluginSupervisor.start({ root, workspaceRoots: [] }))
    await attach(root, workspaces[0]!)
    const launch = vi.fn(async () => {})
    await expect(
      attach(root, workspaces[1]!, {
        wire: { ...OWNER_WIRE, major: OWNER_WIRE.major + 1 },
        launch,
      }),
    ).rejects.toMatchObject({ code: 'incompatible' })
    expect(launch).not.toHaveBeenCalled()
  })
}
