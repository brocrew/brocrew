import { afterEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parsePluginManifest } from '../src/main/plugins/package-schema'
import { createContributionRegistry, pluginContributions } from '../src/main/plugins/contributions'
import { loadRepoPluginList } from '../src/main/plugins/catalogue/repo-list'
import { hookOnlyFields, manifestFor, packageFixture, verified } from './plugin-package-fixtures'
import { repoListFor } from './plugin-repo-list-fixtures'

const target = { os: 'linux', cpu: 'x64' } as const
const folders: string[] = []
const modernManifest = () => ({ ...manifestFor(), ...hookOnlyFields() })
afterEach(async () => {
  vi.unstubAllGlobals()
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true })
})

describe('versioned contribution metadata', () => {
  it('reads a hook-only Node manifest without inventing tools or configuration', () => {
    const manifest = parsePluginManifest(Buffer.from(JSON.stringify(modernManifest())))
    const pkg = packageFixture({ manifest })
    const contributions = pluginContributions(verified(pkg))
    expect(contributions.executor).toEqual({ kind: 'node', entry: 'dist/recipe.mjs' })
    expect(contributions.tools).toBeNull()
    expect(contributions.configuration).toBeNull()
  })
  it.each(['speech.transcribe', 'transcript.cleanup'])(
    'keeps reserved %s visibly unsupported',
    (kind) => {
      const raw = modernManifest()
      raw.hooks = [
        {
          id: 'fictional-engine',
          kind,
          api: 1,
          optional: true,
          inputs:
            kind === 'speech.transcribe' ? ['audio', 'vocabulary'] : ['transcript', 'vocabulary'],
        },
      ]
      const manifest = parsePluginManifest(Buffer.from(JSON.stringify(raw)))
      const entries = pluginContributions(verified(packageFixture({ manifest })))
      expect(entries.hooks).toMatchObject([{ kind, supported: false }])
      expect(entries.tools).toBeNull()
      expect(entries.configuration).toBeNull()
    },
  )
  it('refuses undeclared executable paths and required unknown hooks', () => {
    const raw = modernManifest()
    raw.executor.entry = 'not-in-the-inventory.mjs'
    expect(() => parsePluginManifest(Buffer.from(JSON.stringify(raw)))).toThrow()
    const required = modernManifest()
    Object.assign(required.hooks[0]!, { optional: false })
    expect(() => parsePluginManifest(Buffer.from(JSON.stringify(required)))).toThrow()
  })
  it('binds registrations to verified bytes and invalidates stale run authority', () => {
    const pkg = packageFixture({
      manifest: parsePluginManifest(Buffer.from(JSON.stringify(modernManifest()))),
    })
    const checked = verified(pkg)
    const registry = createContributionRegistry()
    const identity = {
      pluginId: pkg.manifest.id,
      releaseDigest: pkg.release.archive.sha256,
      installId: randomUUID(),
      incarnation: randomUUID(),
      runId: randomUUID(),
      workspaceId: randomUUID(),
      switchRevision: 0,
    }
    expect(() => registry.register({ ...checked }, identity, () => true)).toThrow()
    let live = true
    const entry = registry.register(checked, identity, () => live)
    expect(entry.current()).toBe(true)
    live = false
    expect(entry.current()).toBe(false)
    live = true
    registry.revoke(pkg.manifest.id)
    expect(entry.current()).toBe(false)
  })
  it('loads a slow catalogue while bytes keep arriving', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'fictional-slow-catalogue-')))
    folders.push(root)
    const pkg = packageFixture()
    const bytes = Buffer.from(JSON.stringify(repoListFor(pkg.release)))
    const split = Math.floor(bytes.length / 2)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      let cancel = () => {}
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          const first = setTimeout(() => controller.enqueue(bytes.subarray(0, split)), 6_000)
          const last = setTimeout(() => {
            controller.enqueue(bytes.subarray(split))
            controller.close()
          }, 31_000)
          cancel = () => {
            clearTimeout(first)
            clearTimeout(last)
          }
        },
        cancel() {
          cancel()
        },
      })
      vi.stubGlobal('fetch', async () => new Response(body))
      const received = loadRepoPluginList({ root, target, appVersion: '1.0.0' }).then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      )
      await vi.advanceTimersByTimeAsync(31_000)
      expect(await received).toMatchObject({
        value: { entries: [expect.objectContaining({ id: pkg.release.id })] },
      })
    } finally {
      vi.useRealTimers()
    }
  })
})
