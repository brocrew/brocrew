import * as macLineage from '../lib/mac-candidate-lineage.mjs'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import ts from 'typescript'
import {
  unpackDownloadedMacZip,
  quitRestartedMacApp,
  waitForNativeMacDownload,
  requestNativeMacRestart,
  pressCheckForTheCandidate,
  installFromDiskImage,
} from '../lib/mac-native-upgrade.mjs'
import { requireEvidence } from '../lib/mac-update-test.mjs'
import { nativeWorkspaceFromRegistry, nativeWorkspaceStartup } from '../mac-native-workspace.mjs'

const folders = []
const folder = () => {
  const path = realpathSync(mkdtempSync(join(tmpdir(), 'mac-native-upgrade-')))
  folders.push(path)
  return path
}
afterEach(() => {
  vi.restoreAllMocks()
  for (const path of folders.splice(0)) rmSync(path, { recursive: true, force: true })
})

it.each(['valid', 'size', 'sha512'])('checks the native ZIP before unpacking: %s', async (kind) => {
  const home = folder(),
    app = join(home, 'BroCrew.app')
  const resources = join(app, 'Contents', 'Resources')
  const pending = join(home, 'Library', 'Caches', 'fictional-updater', 'pending')
  mkdirSync(resources, { recursive: true })
  mkdirSync(pending, { recursive: true })
  writeFileSync(join(resources, 'app-update.yml'), 'updaterCacheDirName: fictional-updater\n')
  writeFileSync(join(pending, 'update-info.json'), JSON.stringify({ fileName: 'candidate.zip' }))
  const zip = join(pending, 'candidate.zip'),
    bytes = Buffer.from('fictional signed ZIP bytes')
  writeFileSync(zip, bytes)
  const published = {
    size: bytes.length + (kind === 'size' ? 1 : 0),
    sha512: kind === 'sha512' ? 'wrong' : createHash('sha512').update(bytes).digest('base64'),
  }
  const run = vi.fn(),
    unpacked = join(home, 'unpacked')
  const result = unpackDownloadedMacZip({ app, home, published, unpacked, run })
  if (kind === 'valid') {
    await expect(result).resolves.toEqual({ zip, bundle: join(unpacked, 'BroCrew.app') })
    expect(run).toHaveBeenCalledExactlyOnceWith('/usr/bin/ditto', ['-x', '-k', zip, unpacked])
  } else {
    await expect(result).rejects.toThrow('Downloaded ZIP bytes or feed SHA-512 differ.')
    expect(run).not.toHaveBeenCalled()
  }
})

it('retains a native download error instead of treating it as restart-ready', async () => {
  const cdp = {
    evaluate: vi.fn(async () => ({ state: { kind: 'error', message: 'ZIP staging failed' } })),
  }
  await expect(waitForNativeMacDownload(cdp, '0.2.23', 'ready')).rejects.toThrow(
    'ZIP staging failed',
  )
})

it('does not signal a restarted process whose identity changed', async () => {
  const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)
  const child = {
    pid: 123,
    started: 'original',
    command: '/Applications/BroCrew.app/Contents/MacOS/BroCrew',
  }
  await expect(
    quitRestartedMacApp(child, async () => ({ ...child, started: 'reused' })),
  ).rejects.toThrow('Restarted test process identity changed before quit.')
  expect(kill).not.toHaveBeenCalled()
})

it('presses native restart and keeps B alive until its candidate checkpoint completes', async () => {
  for (const confirmsRestart of [false, true]) {
    for (const disconnected of [false, true]) {
      const source = ts.createSourceFile(
        'mac-signed-upgrade.mjs',
        readFileSync(new URL('../mac-signed-upgrade.mjs', import.meta.url), 'utf8'),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.JS,
      )
      const restart = source.statements.find(
        (node) => ts.isFunctionDeclaration(node) && node.name?.text === 'nativeRestart',
      )
      expect(restart).toBeDefined()
      const order = [],
        previous = { pid: 123, stage: 'a', log: '/evidence/a.log', browser: { close: vi.fn() } }
      const workspace = {
        name: 'Default',
        data: '/fictional/default',
        cdp: { close: vi.fn(), evaluate: vi.fn(async () => confirmsRestart) },
        result: {},
        baseline: {
          workspaceId: 'workspace-Default',
          before: { migrations: [{ created_at: 1, hash: 'a' }] },
          copiesBefore: ['default-A-copy'],
          registryBefore: {
            workspaces: [
              { path: '/fictional/default', lastOpenedAt: 1 },
              { path: '/fictional/WorkspaceB', lastOpenedAt: 2 },
            ],
          },
        },
      }
      const nativeWorkspace = {
        name: 'WorkspaceB',
        data: '/fictional/WorkspaceB',
        result: {},
        baseline: {
          workspaceId: 'workspace-B',
          copiesBefore: ['A-copy'],
          before: { migrations: [{ created_at: 1, hash: 'a' }] },
        },
      }
      const restartedWorkspace = confirmsRestart ? workspace : nativeWorkspace
      const startup = {
        appVersion: '0.2.23',
        successfulStarts: 1,
        checkpointId: 'B-copy',
        workspaceId: restartedWorkspace.baseline.workspaceId,
      }
      const summary = { replacementCount: 0 }
      const fixture = {
        active: previous,
        squirrelApp: null,
        workspace,
        summary,
        app: '/Applications/BroCrew.app',
        data: '/fictional/default',
        evidence: '/evidence',
        settings: '/fictional/settings.json',
        join,
        requestNativeMacRestart: (workspace, version, options) =>
          requestNativeMacRestart(workspace, version, { ...options, readLog: fixture.readFile }),
        nativeWorkspaceFromRegistry,
        nativeWorkspaceStartup,
        macLineage: {
          ...macLineage,
          packagedCandidateLineage: vi.fn(() => {
            expect(summary.installedCandidate).toEqual({ version: '0.2.23' })
            return [
              { createdAt: 1, hash: 'a' },
              { createdAt: 2, hash: 'b' },
            ]
          }),
        },
        candidateLineage: undefined,
        workspaces: [workspace, nativeWorkspace],
        VERSION_B: '0.2.23',
        candidate: { source: 'original-signed-source' },
        selectWorkspace: vi.fn(),
        requireEvidence,
        click: vi.fn(async (_cdp, selector) => {
          order.push(
            selector === '[data-cy=updates-restart]' ? 'restart-choice' : 'confirm-restart',
          )
          if (
            disconnected &&
            selector ===
              (confirmsRestart ? '[data-cy=updates-confirm-now]' : '[data-cy=updates-restart]')
          )
            throw new Error('Input.dispatchMouseEvent: the window’s DevTools connection closed')
        }),
        run: vi.fn(),
        processInfo: vi.fn(async () => {
          expect(order).toContain(confirmsRestart ? 'confirm-restart' : 'restart-choice')
          return null
        }),
        waitFor: async (check) => {
          expect(await check()).toBe(true)
        },
        readFile: vi.fn(async (path) => {
          if (path === fixture.settings)
            return JSON.stringify({
              updateReopen: {
                executable: join(fixture.app, 'Contents', 'MacOS', 'BroCrew'),
                version: '0.2.23',
                folders: [workspace.data],
              },
            })
          return path === join(fixture.evidence, 'a.stdout.log')
            ? confirmsRestart
              ? 'updates: 0.2.23 is ready: restart to update'
              : 'updates: restarting to install 0.2.23'
            : 'BroCrew shut down in 10ms\nclose its sessions\nkeep its unsent drafts\ndrain its archive work\nclose its database'
        }),
        observeMacReplacement: vi.fn(async () => {
          order.push('native-B')
          return { pid: 456 }
        }),
        macFirstStartReceipt: vi.fn(async () => {
          expect(summary.restart.restarted).toEqual({ pid: 456 })
          expect(summary.restart.workspace).toEqual({
            name: restartedWorkspace.name,
            path: restartedWorkspace.data,
          })
          expect(summary.restart.origin).toEqual({ name: 'Default', path: workspace.data })
          return startup
        }),
        completedProofCopy: vi.fn(async () => {
          order.push('completed-B-copy')
          return {
            manifest: {
              id: 'B-copy',
              workspaceId: restartedWorkspace.baseline.workspaceId,
              madeBy: { appVersion: '0.2.23', build: 'original-signed-source' },
            },
          }
        }),
        bundleChecked: vi.fn(async () => ({ version: '0.2.23' })),
        passed: vi.fn(),
        quitRestartedMacApp: vi.fn(async () => {
          order.push('quit-native-B')
          return null
        }),
        requireNoInstalledProcesses: vi.fn(async () => order.push('no-app-or-ShipIt')),
      }
      const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
      await new AsyncFunction(
        'fixture',
        `let { ${Object.keys(fixture).join(', ')} } = fixture\n${restart.getText(source)}\nawait nativeRestart(workspace)`,
      )(fixture)
      expect(order).toEqual([
        'restart-choice',
        ...(confirmsRestart ? ['confirm-restart'] : []),
        'native-B',
        'completed-B-copy',
        'quit-native-B',
        'no-app-or-ShipIt',
      ])
      expect(fixture.readFile).toHaveBeenCalledWith(join(fixture.evidence, 'a.stdout.log'), 'utf8')
      expect(fixture.readFile).toHaveBeenCalledWith('/evidence/a.log', 'utf8')
      expect(workspace.cdp.evaluate).toHaveBeenCalledExactlyOnceWith(
        "return typeof window.api.updates.restartPlan === 'function'",
      )
      expect(fixture.click.mock.calls).toEqual([
        [workspace.cdp, '[data-cy=updates-restart]'],
        ...(confirmsRestart ? [[workspace.cdp, '[data-cy=updates-confirm-now]']] : []),
      ])
      expect(fixture.observeMacReplacement).toHaveBeenCalledExactlyOnceWith({
        app: fixture.app,
        version: '0.2.23',
        previous,
        run: fixture.run,
        processInfo: fixture.processInfo,
      })
      expect(fixture.run).not.toHaveBeenCalled()
      expect(fixture.quitRestartedMacApp).toHaveBeenCalledExactlyOnceWith(
        { pid: 456 },
        fixture.processInfo,
      )
      expect(fixture.completedProofCopy).toHaveBeenCalledExactlyOnceWith(
        restartedWorkspace.data,
        new Set(restartedWorkspace.baseline.copiesBefore),
      )
      expect(fixture.macFirstStartReceipt).toHaveBeenCalledExactlyOnceWith(
        restartedWorkspace.data,
        '0.2.23',
      )
      if (confirmsRestart)
        expect(workspace.result.nativeInstallChoice).toEqual({
          executable: join(fixture.app, 'Contents', 'MacOS', 'BroCrew'),
          version: '0.2.23',
          folders: [workspace.data],
        })
      else expect(workspace.result.nativeInstallChoice).toBeUndefined()
      expect(summary.replacementCount).toBe(1)
      expect((confirmsRestart ? nativeWorkspace : workspace).result.nativeStartup).toBeUndefined()
      expect(restartedWorkspace.result.nativeStartup.completedCheckpointId).toBe('B-copy')
      expect(restartedWorkspace.result.nativeStartup.checkpointId).toBe('B-copy')
    }
  }
})

it('offers the candidate only after the app has looked by itself, then presses the button', async () => {
  const done = []
  const states = [
    { kind: 'idle', upToDate: false },
    { kind: 'checking' },
    { kind: 'idle', upToDate: true },
  ]
  const cdp = {
    evaluate: async () => {
      done.push('read')
      return { state: states.shift() }
    },
  }
  await pressCheckForTheCandidate(
    cdp,
    () => done.push('offer'),
    async (_cdp, selector) => done.push(selector),
  )
  expect(done).toEqual(['read', 'read', 'read', 'offer', '[data-cy=updates-check]'])
})

it('copies the app out of a disk image and detaches it, also when the copy fails', async () => {
  for (const fails of [false, true]) {
    const plist = vi.fn(async () => ({ 'system-entities': [{}, { 'mount-point': '/mounted' }] }))
    const run = vi.fn(async (program) => {
      if (fails && program === '/usr/bin/ditto') throw new Error('the copy failed')
    })
    const copied = installFromDiskImage('/built.dmg', '/Applications/BroCrew.app', { run, plist })
    if (fails) await expect(copied).rejects.toThrow('the copy failed')
    else await copied
    expect(run.mock.calls).toEqual([
      [
        '/usr/bin/ditto',
        ['--rsrc', '--extattr', join('/mounted', 'BroCrew.app'), '/Applications/BroCrew.app'],
      ],
      ['/usr/bin/hdiutil', ['detach', '/mounted']],
    ])
  }
})

// A release runs the signed Mac upgrade and nothing else on a Mac, so the check has to be its end.
it('ends a passed signed upgrade with the new build updating itself', () => {
  const source = ts.createSourceFile(
    'mac-signed-upgrade.mjs',
    readFileSync(new URL('../mac-signed-upgrade.mjs', import.meta.url), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  )
  const last = source.statements.at(-1)
  expect(last.getText(source)).toContain('mac-update-itself.mjs')
  const end = new Function(
    'summary',
    'values',
    'spawnSync',
    'process',
    'candidate',
    'evidenceRoot',
    'join',
    'here',
    last.getText(source).replaceAll('import.meta.dirname', 'here'),
  )
  // A release has no markers, also when its tag sits on the same commit as the published one; only
  // the made-up builds of a rehearsal carry them.
  for (const [success, sameCode, marker, status, runs, exitCode] of [
    [true, false, undefined, 0, 1, undefined],
    [true, true, undefined, 0, 1, undefined],
    [true, false, undefined, 1, 1, 1],
    [true, false, undefined, null, 1, 1],
    [false, false, undefined, 0, 0, undefined],
    [true, true, 'mac-b-abc', 0, 0, undefined],
  ]) {
    const spawnSync = vi.fn(() => ({ status }))
    const fake = { execPath: '/node' }
    end(
      { success, sameCode },
      { 'marker-b': marker },
      spawnSync,
      fake,
      { directory: '/candidate', source: 'abc' },
      '/evidence',
      join,
      '/scripts',
    )
    expect(spawnSync).toHaveBeenCalledTimes(runs)
    expect(fake.exitCode).toBe(exitCode)
    if (runs === 1)
      expect(spawnSync.mock.calls[0]).toEqual([
        '/node',
        [
          join('/scripts', 'mac-update-itself.mjs'),
          '--candidate',
          '/candidate',
          '--candidate-source',
          'abc',
          '--evidence',
          join('/evidence', 'update-itself'),
        ],
        { stdio: 'inherit', timeout: 900_000 },
      ])
  }
})
