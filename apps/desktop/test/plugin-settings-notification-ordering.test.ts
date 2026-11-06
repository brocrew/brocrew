import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { connectPersonPluginControl } from '../src/main/plugins/lifecycle/person-control'
import { connectPluginSettings } from '../src/main/plugins/lifecycle/settings-client'
import { PluginPackageVault } from '../src/main/plugins/lifecycle/vault'
import { pluginSha256 } from '../src/main/plugins/package-digests'
import type { PluginHostSnapshot } from '../src/shared/plugin-host'
import { genericUiFixture } from './plugin-ui-fixtures'

vi.mock('../src/main/plugins/lifecycle/person-control', async (original) => ({
  ...(await original<typeof import('../src/main/plugins/lifecycle/person-control')>()),
  connectPersonPluginControl: vi.fn(),
}))

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((yes) => {
    resolve = yes
  })
  return { promise, resolve }
}
const closes: Array<() => Promise<void>> = []
const roots: string[] = []
afterEach(async () => {
  try {
    for (const close of closes.splice(0)) await close()
  } finally {
    vi.restoreAllMocks()
    for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
  }
})

async function settings() {
  const root = await mkdtemp(join(tmpdir(), 'fictional-settings-order-'))
  roots.push(root)
  const pkg = genericUiFixture()
  vi.spyOn(PluginPackageVault.prototype, 'load').mockResolvedValue(pkg.verified)
  const id = pkg.verified.manifest.id
  const installation = {
    pluginId: id,
    installId: randomUUID(),
    incarnation: randomUUID(),
    lifecycleSequence: 1,
    releaseRevision: 1,
    configRevision: 0,
    phase: 'active' as const,
    release: {
      version: pkg.verified.manifest.version,
      archiveSha256: pkg.binding.releaseDigest,
      manifestSha256: pluginSha256(pkg.verified.readFile('plugin.json')!),
      dataSchema: 1,
    },
  }
  let receive!: (input: unknown) => Promise<unknown>
  let snapshot = async (): Promise<PluginHostSnapshot> => ({
    contributions: [],
    notifications: [],
    settingsViews: [],
  })
  const channel = {
    call: vi.fn(async (input: { kind: string }) => {
      switch (input.kind) {
        case 'attach':
        case 'detach':
          return true
        case 'features':
          return { features: ['plugin-host-v1'] }
        case 'screen':
          return installation
        case 'host-screen':
          return {
            installation,
            instanceId: 'fictional-run',
            viewId: randomUUID(),
            contributionHandle: 'fictional-settings',
            page: { title: 'Fictional recipes', entry: 'ui/index.html', assets: ['ui/index.html'] },
          }
        case 'host-snapshot':
          return snapshot()
        default:
          throw new Error(`Unexpected fictional command: ${input.kind}`)
      }
    }),
    onClose: vi.fn(),
    close: vi.fn(),
  }
  vi.mocked(connectPersonPluginControl).mockImplementation(async (options) => {
    receive = options.handle
    return channel as unknown as Awaited<ReturnType<typeof connectPersonPluginControl>>
  })
  const revoke = vi.fn(async (_id: string, _installId: string) => true)
  const client = await connectPluginSettings({
    root,
    path: join(root, 'fictional.sock'),
    personKey: 'a'.repeat(64),
    target: { os: 'linux', cpu: 'x64' },
    appVersion: '1.0.0',
    catalogue: { bytes: Buffer.from('{"format":3,"entries":[]}') },
    projection: { workspaceId: randomUUID(), revoke },
  })
  closes.push(() => client.close())
  return {
    client,
    id,
    installation,
    revoke,
    notify: (input: unknown) => receive(input),
    snapshot: (read: typeof snapshot) => {
      snapshot = read
    },
  }
}

it('does not close a new same-install screen when an older legacy revoke arrives', async () => {
  const f = await settings()
  const old = await f.client.screen(f.id)
  const deliver = deferred<void>()
  const delayedRevoke = deliver.promise.then(() =>
    f.notify({ kind: 'revoke', pluginId: f.id, installId: old.binding.installId }),
  )
  const replacement = await f.client.screen(f.id)
  const closed = vi.fn()
  replacement.onInvalidate(closed)
  expect(replacement.binding.installId).toBe(old.binding.installId)
  expect(old.current(old.binding)).toBe(false)
  expect(replacement.current(replacement.binding)).toBe(true)

  deliver.resolve()
  await expect(delayedRevoke).resolves.toBe(true)
  expect(f.revoke).toHaveBeenCalledExactlyOnceWith(f.id, f.installation.installId)
  expect(replacement.current(replacement.binding)).toBe(true)
  expect(replacement.tools.current()).toBe(true)
  expect(closed).not.toHaveBeenCalled()
})

it.each(['host-changed', 'host-settings-open'] as const)(
  'ignores an older %s snapshot for a replacement screen and honors a current removal',
  async (kind) => {
    const f = await settings()
    const old = await f.client.screen(f.id)
    const entered = deferred<void>(),
      reply = deferred<PluginHostSnapshot>()
    f.snapshot(() => {
      entered.resolve()
      return reply.promise
    })
    const notification =
      kind === 'host-changed'
        ? { kind }
        : { kind, pluginId: f.id, viewId: old.hostViewId!, handle: 'fictional-settings' }
    await f.notify(notification)
    await entered.promise
    const replacement = await f.client.screen(f.id)
    const closed = vi.fn()
    replacement.onInvalidate(closed)
    expect(replacement.binding.installId).toBe(old.binding.installId)
    expect(replacement.hostViewId).not.toBe(old.hostViewId)

    reply.resolve({ contributions: [], notifications: [], settingsViews: [] })
    // Run the fulfilled snapshot continuation before checking the replacement's lifetime.
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(old.current(old.binding)).toBe(false)
    expect(replacement.current(replacement.binding)).toBe(true)
    expect(closed).not.toHaveBeenCalled()

    const removed = deferred<void>()
    replacement.onInvalidate(() => removed.resolve())
    f.snapshot(async () => ({ contributions: [], notifications: [], settingsViews: [] }))
    await f.notify({ kind: 'host-changed' })
    await removed.promise
    expect(replacement.current(replacement.binding)).toBe(false)
    expect(replacement.tools.current()).toBe(false)
    expect(closed).toHaveBeenCalledOnce()
  },
)
