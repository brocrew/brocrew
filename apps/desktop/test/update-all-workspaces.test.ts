import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { workspaceUpdate, type WorkspaceUpdateRequest } from '../src/main/update-workspaces'
import {
  closesAfterAnUpdateThatOpensNone,
  forgetUpdateWorkspaces,
  rememberUpdateWorkspaces,
  takeUpdateWorkspaces,
  updateWorkspacesToReopen,
} from '../src/main/update-settings'
import { macAppProcessesIn } from '../src/main/other-brobots'

function cluster(held = false, ownerReady = false) {
  const actors = new Map<string, ReturnType<typeof workspaceUpdate>>()
  const journal: string[] = []
  const saves = new Map<string, () => void>()
  const failures = new Set<string>()
  const silent = new Set<string>()
  const quitting = new Set<string>()
  const downloaded = new Set(['/workspace-1', '/workspace-2'])
  if (ownerReady) downloaded.add('/workspace-0')
  const lostDiscoveries = new Map<string, Promise<void>>()
  let remembered: readonly string[] | null = null
  let loseInstallReply = false
  let installTarget: string | null = null
  let refuseInstall = false
  let refuseQuit = false
  for (let i = 0; i < 3; i += 1) {
    const folder = `/workspace-${i}`
    const saved = held
      ? new Promise<void>((resolve) => saves.set(folder, resolve))
      : Promise.resolve()
    const actor: ReturnType<typeof workspaceUpdate> = workspaceUpdate({
      self: { folder, pid: i + 1, startedAt: i, name: folder, executable: '/BroCrew' },
      ready: () => downloaded.has(folder),
      discover: async () => {
        const lost = lostDiscoveries.get(folder)
        lostDiscoveries.delete(folder)
        if (lost) {
          await lost
          throw new Error('A running copy of BroCrew could not be matched to its workspace')
        }
        return [...actors.values()].map((peer) => peer.details())
      },
      request: async (peer, request) => {
        const target = actors.get(peer.folder)
        if (!target) throw new Error('workspace closed before acknowledgement')
        if (silent.has(peer.folder)) throw new Error(`The workspace ${peer.name} did not answer`)
        if (request.kind === 'quit' && refuseQuit) throw new Error('quit not delivered')
        if (request.kind === 'install' && refuseInstall) throw new Error('not delivered')
        await target.receive(request)
        if (request.kind === 'install') installTarget = peer.folder
        // The quit that carries the install out: its reply is the one that can be lost.
        if (request.kind === 'quit' && peer.folder === installTarget && loseInstallReply)
          throw Object.assign(new Error('install reply lost'), { updateRequestSent: true })
      },
      prepare: async () => {
        journal.push(`prepare ${i}`)
        if (failures.has(folder)) throw new Error('disk full')
        await saved
        journal.push(`saved ${i}`)
        journal.push(`closed database ${i}`)
      },
      remember: (_version, folders) => {
        remembered = folders
      },
      forget: () => {
        remembered = null
      },
      report: (error) => journal.push(`reply error ${String(error)}`),
      quit: () => {
        journal.push(`quit ${i}`)
        quitting.add(folder)
        actor.finishQuit()
      },
      install: () => journal.push(`native install ${i}`),
      quitting: () => quitting.has(folder),
      running: (workspace) => actors.has(workspace.folder),
      reopen: () => journal.push(`reopen ${i}`),
      stayStopped: () => journal.push(`stays stopped ${i}`),
      givenUp: () => {},
    })
    actors.set(folder, actor)
  }
  return {
    actors,
    journal,
    saves,
    failures,
    silent,
    quitting,
    downloaded,
    lostDiscoveries,
    remembered: () => remembered,
    refuseQuit: () => {
      refuseQuit = true
    },
    allowQuit: () => {
      refuseQuit = false
    },
    refuseInstall: () => {
      refuseInstall = true
    },
    allowInstall: () => {
      refuseInstall = false
    },
    loseInstallReply: () => {
      loseInstallReply = true
    },
    first: actors.get('/workspace-1')!,
    second: actors.get('/workspace-2')!,
  }
}

it('waits for all three durable preparations with the installer last, then installs once and quits the leader last', async () => {
  const c = cluster(true)
  const updating = c.first.restart('0.2.24')
  for (let tick = 0; tick < 12; tick += 1) await Promise.resolve()
  expect(c.journal.filter((step) => step.startsWith('prepare'))).toEqual(['prepare 0'])
  c.saves.get('/workspace-0')!()
  for (let tick = 0; tick < 12; tick += 1) await Promise.resolve()
  expect(c.journal.filter((step) => step.startsWith('prepare'))).toEqual(['prepare 0', 'prepare 2'])
  c.saves.get('/workspace-2')!()
  for (let tick = 0; tick < 12; tick += 1) await Promise.resolve()
  expect(c.journal.filter((step) => step.startsWith('prepare'))).toHaveLength(3)
  expect(c.remembered()).toBeNull()
  expect(c.journal.some((step) => step.includes('native'))).toBe(false)
  c.saves.get('/workspace-1')!()
  await updating
  expect(c.remembered()).toEqual(['/workspace-1', '/workspace-0', '/workspace-2'])
  expect(c.journal.slice(-4)).toEqual(['quit 2', 'quit 1', 'native install 1', 'quit 0'])
  for (let i = 0; i < 3; i += 1) {
    expect(c.journal.indexOf(`closed database ${i}`)).toBeLessThan(
      c.journal.indexOf('native install 1'),
    )
  }
})

it('joins simultaneous clicks at the same oldest workspace, including one that has no download', async () => {
  const c = cluster()
  await Promise.all([
    c.first.restart('0.2.24'),
    c.second.restart('0.2.24'),
    c.first.restart('0.2.24'),
  ])
  expect(c.journal.filter((step) => step.includes('native install'))).toEqual(['native install 1'])
  expect(c.journal.filter((step) => step.startsWith('prepare'))).toHaveLength(3)
  c.first.finishQuit()
  c.first.finishQuit()
  const repeat: WorkspaceUpdateRequest = { kind: 'quit', owner: { folder: '/workspace-0', pid: 1 } }
  await c.second.receive(repeat)
  await c.second.receive(repeat)
  expect(c.journal.filter((step) => step === 'quit 2')).toHaveLength(1)
  expect(c.journal.filter((step) => step.includes('native install'))).toHaveLength(1)
})

it('a failed final save neither remembers a reopen set nor installs, and an explicit retry can finish', async () => {
  const c = cluster()
  c.failures.add('/workspace-2')
  await expect(c.first.restart('0.2.24')).rejects.toThrow('disk full')
  expect(c.remembered()).toBeNull()
  expect(c.journal.some((step) => step.startsWith('quit'))).toBe(false)
  c.failures.clear()
  await c.first.restart('0.2.24')
  expect(c.journal.filter((step) => step.includes('native install'))).toHaveLength(1)
})

it('a workspace that does not answer stops the update before the installer stops, and the stopped ones reopen', async () => {
  const c = cluster()
  c.silent.add('/workspace-2')
  await expect(c.first.restart('0.2.24')).rejects.toThrow(
    'The workspace /workspace-2 did not answer',
  )
  expect(c.journal).toContain('prepare 0')
  expect(c.journal).not.toContain('prepare 1')
  expect(c.journal.filter((step) => step.startsWith('reopen'))).toEqual(['reopen 0'])
  expect(c.journal.some((step) => step.startsWith('quit') || step.includes('native'))).toBe(false)
  expect(c.first.stoppedWithoutUpdate()).toBe(false)
  expect([...c.actors.values()].some((actor) => actor.holdQuit())).toBe(false)
})

it('a failure among the workspaces that can reopen leaves every ready workspace untouched', async () => {
  const c = cluster()
  c.failures.add('/workspace-0')
  await expect(c.first.restart('0.2.24')).rejects.toThrow('disk full')
  expect(c.journal.filter((step) => step.startsWith('prepare'))).toEqual(['prepare 0'])
  expect(c.journal.filter((step) => step.startsWith('reopen'))).toEqual(['reopen 0'])
  expect(c.journal.some((step) => step.startsWith('stays stopped'))).toBe(false)
})

it('a workspace the person is already quitting is not reopened when the update stops', async () => {
  const c = cluster()
  c.quitting.add('/workspace-0')
  c.failures.add('/workspace-0')
  await expect(c.first.restart('0.2.24')).rejects.toThrow('disk full')
  expect(c.journal.some((step) => step.startsWith('reopen'))).toBe(false)
  expect(c.journal.some((step) => step.startsWith('stays stopped'))).toBe(false)
  expect(c.journal).not.toContain('quit 0')
})

it('a quit the person gave up on leaves a later stopped update free to reopen the workspace', async () => {
  const c = cluster()
  expect(c.actors.get('/workspace-0')!.holdQuit()).toBe(false)
  c.failures.add('/workspace-2')
  await expect(c.first.restart('0.2.24')).rejects.toThrow('disk full')
  expect(c.journal).toContain('reopen 0')
})

it('a quit the update held back is carried out when the update stops, instead of a reopen', async () => {
  const c = cluster(true)
  c.failures.add('/workspace-2')
  const updating = c.first.restart('0.2.24')
  for (let tick = 0; tick < 12; tick += 1) await Promise.resolve()
  const preparing = c.actors.get('/workspace-0')!
  expect(preparing.holdQuit()).toBe(true)
  c.saves.get('/workspace-0')!()
  await expect(updating).rejects.toThrow('disk full')
  expect(c.journal).toContain('quit 0')
  expect(c.journal).not.toContain('reopen 0')
  expect(c.journal).not.toContain('quit 2')
})

it('a refused install is found before any workspace is told to quit, and each stopped one reopens', async () => {
  const c = cluster()
  c.downloaded.delete('/workspace-2')
  c.refuseInstall()
  await expect(c.first.restart('0.2.24')).rejects.toThrow('not delivered')
  expect(c.journal).not.toContain('quit 2')
  expect(c.journal.filter((step) => step.startsWith('reopen'))).toEqual(['reopen 2', 'reopen 0'])
})

it('a workspace the person quit during the update stays closed after the update told it to quit too', async () => {
  const c = cluster(true)
  c.downloaded.delete('/workspace-2')
  c.refuseInstall()
  const updating = c.first.restart('0.2.24')
  for (let tick = 0; tick < 12; tick += 1) await Promise.resolve()
  expect(c.actors.get('/workspace-2')!.holdQuit()).toBe(true)
  for (const save of c.saves.values()) save()
  await expect(updating).rejects.toThrow('not delivered')
  expect(c.journal).toContain('quit 2')
  expect(c.journal.filter((step) => step.startsWith('reopen'))).toEqual(['reopen 0'])
})

it('a workspace the person quit during an update that installs is not reopened by the new version', async () => {
  const c = cluster(true)
  c.downloaded.delete('/workspace-2')
  const updating = c.first.restart('0.2.24')
  for (let tick = 0; tick < 12; tick += 1) await Promise.resolve()
  // The person quits this workspace while the update has it stopped.
  expect(c.actors.get('/workspace-2')!.holdQuit()).toBe(true)
  for (const save of c.saves.values()) save()
  await updating
  expect(c.journal.filter((step) => step.includes('native install'))).toEqual(['native install 1'])
  expect(c.journal).toContain('quit 2')
  expect(c.remembered()).toEqual(['/workspace-1', '/workspace-0'])
})

it.each([
  { quit: ['/workspace-1'], reopened: ['/workspace-0', '/workspace-2'] },
  { quit: ['/workspace-0', '/workspace-1', '/workspace-2'], reopened: [] },
])(
  'the new version reopens only the workspaces still wanted, the first leading (quit $quit)',
  async ({ quit, reopened }) => {
    const c = cluster(true)
    c.downloaded.delete('/workspace-2')
    const updating = c.first.restart('0.2.24')
    // The others are prepared first and the installer, /workspace-1, last: each is quit once its
    // preparation has begun.
    for (const group of [['/workspace-0', '/workspace-2'], ['/workspace-1']]) {
      for (let tick = 0; tick < 12; tick += 1) await Promise.resolve()
      for (const folder of group) {
        if (quit.includes(folder)) expect(c.actors.get(folder)!.holdQuit()).toBe(true)
        c.saves.get(folder)!()
      }
    }
    await updating
    expect(c.journal.filter((step) => step.includes('native install'))).toEqual([
      'native install 1',
    ])
    expect(c.remembered()).toEqual(reopened)
  },
)

it('a quit held while the update looks for the workspaces is carried out when that look fails, and no later update quits again', async () => {
  const c = cluster()
  let lose!: () => void
  c.lostDiscoveries.set(
    '/workspace-0',
    new Promise<void>((resolve) => {
      lose = resolve
    }),
  )
  const updating = c.first.restart('0.2.24')
  for (let tick = 0; tick < 12; tick += 1) await Promise.resolve()
  expect(c.actors.get('/workspace-0')!.holdQuit()).toBe(true)
  lose()
  await expect(updating).rejects.toThrow('could not be matched')
  expect(c.journal).toEqual(['quit 0'])
  c.failures.add('/workspace-2')
  await expect(c.first.restart('0.2.24')).rejects.toThrow('disk full')
  expect(c.journal.filter((step) => step === 'quit 0')).toHaveLength(1)
})

it('when the installer itself fails to stop, the others reopen or say they stopped, and so does it', async () => {
  const c = cluster()
  c.failures.add('/workspace-1')
  await expect(c.first.restart('0.2.24')).rejects.toThrow('disk full')
  expect(c.journal.filter((step) => step.startsWith('reopen'))).toEqual(['reopen 0'])
  expect(c.journal.filter((step) => step.startsWith('stays stopped'))).toEqual(['stays stopped 2'])
  expect(c.journal.some((step) => step.startsWith('quit') || step.includes('native'))).toBe(false)
  expect(c.first.stoppedWithoutUpdate()).toBe(true)
})

it('a ready workspace whose own earlier attempt ended still says it stopped for a later one', async () => {
  const c = cluster()
  c.failures.add('/workspace-0')
  await expect(c.first.restart('0.2.24')).rejects.toThrow('disk full')
  c.failures.clear()
  c.failures.add('/workspace-2')
  await expect(c.second.restart('0.2.24')).rejects.toThrow('disk full')
  expect(c.journal.filter((step) => step.startsWith('stays stopped'))).toEqual(['stays stopped 1'])
  expect(c.first.stoppedWithoutUpdate()).toBe(true)
})

it('a workspace prepared by one that then disappears can still be quit', async () => {
  const c = cluster()
  const owner = { folder: '/workspace-0', pid: 1 }
  await c.first.receive({ kind: 'prepare', owner })
  expect(c.first.holdQuit()).toBe(true)
  c.actors.delete(owner.folder)
  expect(c.first.holdQuit()).toBe(false)
})

it('does not elect a different installer when the workspace owning an active operation disappears', async () => {
  const c = cluster()
  const owner = { folder: '/workspace-0', pid: 1 }
  await c.first.receive({ kind: 'prepare', owner })
  c.actors.delete(owner.folder)
  await expect(c.first.restart('0.2.24')).rejects.toThrow('no longer reachable')
  expect(c.journal.some((step) => step.includes('native install'))).toBe(false)
})

it('a lost install reply keeps the reopen set and cannot issue a second uncertain install', async () => {
  const c = cluster()
  c.loseInstallReply()
  await c.first.restart('0.2.24')
  await c.second.restart('0.2.24')
  expect(c.journal).toContain('quit 0')
  expect(c.journal).toContain('quit 2')
  expect(c.journal.filter((step) => step.includes('native install'))).toHaveLength(1)
  expect(c.remembered()).not.toBeNull()
})

it('a refused install keeps its caller and owner open, removes the quit hold, and keeps no stale reopen set', async () => {
  const c = cluster()
  c.refuseInstall()
  await expect(c.first.restart('0.2.24')).rejects.toThrow('not delivered')
  expect(c.remembered()).toBeNull()
  expect(c.journal).not.toContain('quit 0')
  expect(c.journal).not.toContain('quit 1')
  expect([...c.actors.values()].some((actor) => actor.holdQuit())).toBe(false)
  c.allowInstall()
  await c.first.restart('0.2.24')
  expect(c.journal.filter((step) => step.includes('native install'))).toHaveLength(1)
})

it('does not install after an undelivered peer quit, and releases ordinary quit holds', async () => {
  const c = cluster()
  c.refuseQuit()
  await expect(c.first.restart('0.2.24')).rejects.toThrow('quit not delivered')
  expect(c.remembered()).toBeNull()
  expect(c.journal.some((step) => step.includes('native install'))).toBe(false)
  expect([...c.actors.values()].some((actor) => actor.holdQuit())).toBe(false)
  c.allowQuit()
  await c.first.restart('0.2.24')
  expect(c.journal.filter((step) => step.includes('native install'))).toHaveLength(1)
})

it('when the owner is the installer, all peer quit replies precede its local native install', async () => {
  const c = cluster(false, true)
  await c.actors.get('/workspace-0')!.restart('0.2.24')
  expect(c.journal.slice(-4)).toEqual(['quit 1', 'quit 2', 'quit 0', 'native install 0'])
})

it('recovers a prepared peer that exits after its quit reply when install is refused', async () => {
  const c = cluster()
  const folder = '/workspace-2'
  c.downloaded.delete(folder)
  const receive = c.second.receive
  c.second.receive = async (request) => {
    await receive(request)
    if (request.kind === 'quit') c.actors.delete(folder)
  }
  c.refuseInstall()

  await expect(c.first.restart('0.2.24')).rejects.toThrow('not delivered')
  expect(c.journal).toContain('closed database 2')
  expect(c.journal).not.toContain('native install 1')
  expect(c.actors.has(folder) || c.journal.includes('reopen 2')).toBe(true)
})

let folder: string | undefined
afterEach(() => {
  if (folder) rmSync(folder, { recursive: true, force: true })
})

it('only the installed target primary consumes the captured reopen set, preserving other settings', () => {
  folder = mkdtempSync(join(tmpdir(), 'update-reopen-'))
  const file = join(folder, 'settings.json')
  const rest = { updates: { checkAutomatically: false }, other: { kept: true } }
  writeFileSync(file, JSON.stringify(rest))
  rememberUpdateWorkspaces(file, {
    executable: '/BroCrew',
    version: '0.2.24',
    folders: ['/one', '/two', '/three'],
  })
  expect(updateWorkspacesToReopen(file, '/BroCrew', '0.2.23')).toBeNull()
  expect(takeUpdateWorkspaces(file, '/Other.app', '0.2.24', '/one')).toEqual([])
  expect(takeUpdateWorkspaces(file, '/BroCrew', '0.2.24', '/two')).toEqual([])
  expect(takeUpdateWorkspaces(file, '/BroCrew', '0.2.24', '/one')).toEqual([
    '/one',
    '/two',
    '/three',
  ])
  expect(takeUpdateWorkspaces(file, '/BroCrew', '0.2.24', '/one')).toEqual([])
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(rest)
  rememberUpdateWorkspaces(file, { executable: '/BroCrew', version: '0.2.24', folders: ['/one'] })
  forgetUpdateWorkspaces(file)
  expect(updateWorkspacesToReopen(file, '/BroCrew', '0.2.24')).toBeNull()
})

it('the new version an update started after every workspace was quit closes once, and the next launch opens', () => {
  folder = mkdtempSync(join(tmpdir(), 'update-reopen-'))
  const file = join(folder, 'settings.json')
  writeFileSync(file, JSON.stringify({ updates: { checkAutomatically: false } }))
  rememberUpdateWorkspaces(file, { executable: '/BroCrew', version: '0.2.24', folders: [] })
  // Read back at the new version's launch as a set with nothing in it, not as no set.
  expect(updateWorkspacesToReopen(file, '/BroCrew', '0.2.24')?.folders).toEqual([])
  expect(closesAfterAnUpdateThatOpensNone(file)).toBe(true)
  expect(closesAfterAnUpdateThatOpensNone(file)).toBe(false)
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ updates: { checkAutomatically: false } })
  // A set that names a workspace is the ordinary reopen, not a close.
  rememberUpdateWorkspaces(file, { executable: '/BroCrew', version: '0.2.24', folders: ['/one'] })
  expect(closesAfterAnUpdateThatOpensNone(file)).toBe(false)
})

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'a launch that cannot clear the empty set opens as any launch does',
  () => {
    folder = mkdtempSync(join(tmpdir(), 'update-reopen-'))
    const file = join(folder, 'settings.json')
    rememberUpdateWorkspaces(file, { executable: '/BroCrew', version: '0.2.24', folders: [] })
    chmodSync(folder, 0o500)
    try {
      expect(closesAfterAnUpdateThatOpensNone(file)).toBe(false)
    } finally {
      chmodSync(folder, 0o700)
    }
    expect(updateWorkspacesToReopen(file, '/BroCrew', '0.2.24')?.folders).toEqual([])
  },
)

it('the Mac process probe selects the exact executable, excluding helpers and other app copies', () => {
  expect(
    macAppProcessesIn(
      '1 /Applications/BroCrew.app/Contents/MacOS/BroCrew\n2 /Applications/BroCrew.app/Contents/Frameworks/BroCrew Helper\n3 /Other/BroCrew.app/Contents/MacOS/BroCrew\n4 /Applications/BroCrew.app/Contents/MacOS/BroCrew',
      '/Applications/BroCrew.app/Contents/MacOS/BroCrew',
    ),
  ).toEqual([1, 4])
})
