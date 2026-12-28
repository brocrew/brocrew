import { expect, it, vi } from 'vitest'
import { PluginSupervisor } from '../src/main/plugins/supervisor/owner'
import { PluginWorkspaceLease } from '../src/main/plugins/supervisor/client'
import {
  IDLE_STOP_HANDOFF,
  OWNER_WIRE,
  QUIT_RELEASE,
  REQUIRED_OWNER_FEATURES,
  SERVICE_DICTATION_V1,
  SERVICE_READ_ALOUD_V1,
} from '../src/main/plugins/supervisor/protocol'
import { SupervisorStorage } from '../src/main/plugins/supervisor/storage'
import { interpose } from './helpers/supervisor-interpose'
import { deferredRelease } from './helpers/test-timing'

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
  it('drains on the last Quit and keeps the owner available across an update relaunch', async () => {
    const { root, workspaces } = fixture()
    const owner = await PluginSupervisor.start({ root, workspaceRoots: [], idleGraceMs: 600_000 })
    owners.push(owner)
    const first = await attach(root, workspaces[0]!)
    const second = await attach(root, workspaces[1]!)
    const proxy = await interpose(root)
    const { promise, release } = deferredRelease()
    proxy.plan.beforeReply = (request) => (request.includes(first.lease) ? promise : undefined)
    const quitting = first.close('quit')
    try {
      await vi.waitFor(() => expect(owner.valid(first.lease, first.epoch)).toBe(false))
      expect(owner.valid(second.lease, second.epoch)).toBe(true)
      expect(await second.close('relaunch')).toBe(true)
      release()
      expect(await quitting).toBe(true)
    } finally {
      release()
      await quitting
      await proxy.close()
    }

    const reopened = await attach(root, workspaces[1]!)
    expect(reopened.epoch).toBe(second.epoch)
    expect(await reopened.close('quit')).toBe(true)
    await expect(owner.closed).resolves.toBeUndefined()
  })

  it('keeps the grace when Quit releases to an older supervisor', async () => {
    const { root, workspaces } = fixture()
    const wire = {
      ...OWNER_WIRE,
      features: OWNER_WIRE.features.filter((one) => one !== QUIT_RELEASE),
    }
    owners.push(
      await PluginSupervisor.start({ root, workspaceRoots: [], wire, idleGraceMs: 600_000 }),
    )
    const leaving = await attach(root, workspaces[0]!)
    expect(leaving.features).not.toContain(QUIT_RELEASE)
    expect(await leaving.close('quit')).toBe(true)
    expect((await attach(root, workspaces[0]!)).epoch).toBe(leaving.epoch)
  })

  const unmarkedWire = {
    ...OWNER_WIRE,
    features: OWNER_WIRE.features.filter((feature) => !REQUIRED_OWNER_FEATURES.includes(feature)),
  }

  /** The service of a version that did not know one feature yet. */
  const without = (missing: string) => ({
    ...OWNER_WIRE,
    features: OWNER_WIRE.features.filter((feature) => feature !== missing),
  })

  async function leaveUnmarkedOwner(root: string, workspaceRoot: string, wire = unmarkedWire) {
    owners.push(
      await PluginSupervisor.start({
        root,
        workspaceRoots: [],
        wire,
        idleGraceMs: 600_000,
      }),
    )
    const leaving = await attach(root, workspaceRoot, {
      wire,
      requiredOwnerFeatures: [],
    })
    const epoch = leaving.epoch
    expect(await leaving.close()).toBe(true)
    return epoch
  }

  async function recoverAfterTwoDroppedRequests(
    root: string,
    workspaceRoot: string,
    wire = OWNER_WIRE,
  ) {
    const old = await PluginSupervisor.start({ root, workspaceRoots: [], wire })
    owners.push(old)
    const storage = new SupervisorStorage(root, [], false)
    const oldEpoch = storage.read()!.epoch
    storage.close()
    const proxy = await interpose(root)
    proxy.plan.dropRequest = 2
    let proxyClosed = false
    const launch = vi.fn(async () => {
      await proxy.close()
      proxyClosed = true
      await old.shutdown()
      owners.push(await PluginSupervisor.start({ root, workspaceRoots: [] }))
    })
    try {
      const lease = await attach(root, workspaceRoot, { launch })
      return { lease, launch, oldEpoch }
    } finally {
      if (!proxyClosed) await proxy.close()
    }
  }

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
    const oldWire = {
      ...OWNER_WIRE,
      features: OWNER_WIRE.features.filter(
        (feature) => feature !== IDLE_STOP_HANDOFF && !REQUIRED_OWNER_FEATURES.includes(feature),
      ),
    }
    owners.push(await PluginSupervisor.start({ root, workspaceRoots: [], wire: oldWire }))
    const old = await attach(root, workspaces[0]!, { wire: oldWire, requiredOwnerFeatures: [] })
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
  it.each([
    ['required by a fix', unmarkedWire],
    ['from before dictation', without(SERVICE_DICTATION_V1)],
    ['from before reading aloud', without(SERVICE_READ_ALOUD_V1)],
  ])('replaces an idle service %s and lets an older app rejoin it', async (_, wire) => {
    const { root, workspaces } = fixture()
    const oldEpoch = await leaveUnmarkedOwner(root, workspaces[0]!, wire)
    const launch = vi.fn(async () => {
      owners.push(
        await PluginSupervisor.start({
          root,
          workspaceRoots: [],
          idleGraceMs: 600_000,
        }),
      )
    })
    const updated = await attach(root, workspaces[1]!, { launch })
    expect(launch).toHaveBeenCalledOnce()
    expect(updated.epoch).not.toBe(oldEpoch)
    expect(await updated.close()).toBe(true)
    const rolledBack = await attach(root, workspaces[2]!, {
      wire,
      requiredOwnerFeatures: [],
    })
    expect(rolledBack.epoch).toBe(updated.epoch)
  })
  it.each([true, false])(
    'keeps a compatible busy owner without a required fix available (idle handoff: %s)',
    async (hasIdleHandoff) => {
      const { root, workspaces } = fixture()
      const fixFeature = 'service-fix-example'
      const oldWire = {
        ...unmarkedWire,
        features: unmarkedWire.features.filter(
          (feature) => hasIdleHandoff || feature !== IDLE_STOP_HANDOFF,
        ),
      }
      owners.push(await PluginSupervisor.start({ root, workspaceRoots: [], wire: oldWire }))
      const holding = await attach(root, workspaces[0]!, {
        wire: oldWire,
        requiredOwnerFeatures: [],
      })
      const launch = vi.fn(async () => {})
      const updated = await attach(root, workspaces[1]!, {
        wire: { ...OWNER_WIRE, features: [...OWNER_WIRE.features, fixFeature] },
        requiredOwnerFeatures: [...REQUIRED_OWNER_FEATURES, fixFeature],
        launch,
      })
      expect(updated.epoch).toBe(holding.epoch)
      expect(launch).not.toHaveBeenCalled()
      await holding.renew()
      await updated.renew()
    },
  )
  it('does not join an idle owner when its stop request never arrived', async () => {
    const { root, workspaces } = fixture()
    const oldEpoch = await leaveUnmarkedOwner(root, workspaces[0]!)
    const proxy = await interpose(root)
    proxy.plan.dropRequest = 1
    const launch = vi.fn(async () => {})
    try {
      const outcome = await attach(root, workspaces[1]!, { launch }).then(
        async (lease) => {
          await lease.close()
          return { joined: true }
        },
        (error: unknown) => error,
      )
      expect(outcome).toMatchObject({
        code: 'cleanup-pending',
      })
      expect(launch).not.toHaveBeenCalled()
      const storage = new SupervisorStorage(root, [], false)
      try {
        expect(storage.read()).toMatchObject({ epoch: oldEpoch, phase: 'accepting' })
      } finally {
        storage.close()
      }
    } finally {
      await proxy.close()
    }
  })
  it('recovers a stale unmarked owner after stop and probe both go unanswered', async () => {
    const { root, workspaces } = fixture()
    const { lease, launch, oldEpoch } = await recoverAfterTwoDroppedRequests(
      root,
      workspaces[0]!,
      unmarkedWire,
    )
    expect(launch).toHaveBeenCalledOnce()
    expect(lease.epoch).not.toBe(oldEpoch)
    expect(lease.features).toEqual(expect.arrayContaining([...REQUIRED_OWNER_FEATURES]))
  })
  it('does not launch twice when a stopped owner leaves the same empty record', async () => {
    const { root, workspaces } = fixture()
    owners.push(await PluginSupervisor.start({ root, workspaceRoots: [], wire: unmarkedWire }))
    const launch = vi.fn(async () => {})
    await expect(attach(root, workspaces[0]!, { launch })).rejects.toMatchObject({
      code: 'unavailable',
    })
    expect(launch).toHaveBeenCalledOnce()
  })
  it('retries a lost hello against the same accepting owner without another launch', async () => {
    const { root, workspaces } = fixture()
    let proxy: Awaited<ReturnType<typeof interpose>> | undefined
    const launch = vi.fn(async () => {
      if (proxy) return
      owners.push(await PluginSupervisor.start({ root, workspaceRoots: [] }))
      proxy = await interpose(root)
      proxy.plan.lose = 1
    })
    try {
      const lease = await attach(root, workspaces[0]!, { launch })
      expect(launch).toHaveBeenCalledOnce()
      const storage = new SupervisorStorage(root, [], false)
      try {
        expect(storage.read()).toMatchObject({ epoch: lease.epoch, phase: 'accepting' })
      } finally {
        storage.close()
      }
    } finally {
      await proxy?.close()
    }
  })
  it('uses the fenced launcher after two unanswered hellos from a stale owner', async () => {
    const { root, workspaces } = fixture()
    const { lease, launch, oldEpoch } = await recoverAfterTwoDroppedRequests(root, workspaces[0]!)
    expect(launch).toHaveBeenCalledOnce()
    expect(lease.epoch).not.toBe(oldEpoch)
  })
  it.each([true, false])(
    'rechecks a different compatible owner that wins the launch (busy: %s)',
    async (busy) => {
      const { root, workspaces } = fixture()
      const firstEpoch = await leaveUnmarkedOwner(root, workspaces[0]!)
      let successorEpoch: string | undefined
      let peer: PluginWorkspaceLease | undefined
      const launch = vi.fn(async () => {
        if (successorEpoch) {
          owners.push(await PluginSupervisor.start({ root, workspaceRoots: [] }))
          return
        }
        owners.push(await PluginSupervisor.start({ root, workspaceRoots: [], wire: unmarkedWire }))
        const storage = new SupervisorStorage(root, [], false)
        try {
          successorEpoch = storage.read()!.epoch
        } finally {
          storage.close()
        }
        if (busy)
          peer = await attach(root, workspaces[2]!, {
            wire: unmarkedWire,
            requiredOwnerFeatures: [],
          })
      })
      const updated = await attach(root, workspaces[1]!, { launch })
      expect(updated.epoch).not.toBe(firstEpoch)
      if (busy) expect(updated.epoch).toBe(peer!.epoch)
      else expect(updated.epoch).not.toBe(successorEpoch)
      expect(launch).toHaveBeenCalledTimes(busy ? 1 : 2)
      if (peer) await peer.renew()
      await updated.renew()
    },
  )
  it('retries a lost hello on an unchanged marked owner', async () => {
    const { root, workspaces } = fixture()
    const fixFeature = 'service-fix-example'
    const fixedWire = { ...OWNER_WIRE, features: [...OWNER_WIRE.features, fixFeature] }
    const old = await PluginSupervisor.start({ root, workspaceRoots: [], wire: fixedWire })
    owners.push(old)
    const storage = new SupervisorStorage(root, [], false)
    const oldEpoch = storage.read()!.epoch
    storage.close()
    const proxy = await interpose(root)
    proxy.plan.lose = 1
    const launch = vi.fn(async () => {})
    try {
      const updated = await attach(root, workspaces[0]!, {
        wire: fixedWire,
        requiredOwnerFeatures: [fixFeature],
        launch,
      })
      expect(updated.epoch).toBe(oldEpoch)
      expect(updated.features).toContain(fixFeature)
      expect(launch).not.toHaveBeenCalled()
    } finally {
      await proxy.close()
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
