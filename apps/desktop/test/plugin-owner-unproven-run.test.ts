import { randomUUID } from 'node:crypto'
import { lstat, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
const removal = vi.hoisted(() => ({
  /** While set, a run folder's removal waits at its rename; `held` says one is waiting. */
  hold: undefined as Promise<void> | undefined,
  held: false,
  /** The next removal's rename is refused, once. */
  refuseOnce: false,
  /** The next removal of the old proofs folder is refused, once. */
  keepProofsOnce: false,
}))
vi.mock('node:fs/promises', async () => {
  const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  return {
    ...fs,
    rm: (...args: Parameters<typeof fs.rm>) => {
      if (removal.keepProofsOnce && String(args[0]).endsWith('reboot-proofs')) {
        removal.keepProofsOnce = false
        return Promise.reject(Object.assign(new Error('fictional refusal'), { code: 'EPERM' }))
      }
      return fs.rm(...args)
    },
    rename: (...args: Parameters<typeof fs.rename>) => {
      if (removal.refuseOnce && String(args[1]).includes('.removing-')) {
        removal.refuseOnce = false
        return Promise.reject(Object.assign(new Error('fictional refusal'), { code: 'EPERM' }))
      }
      if (removal.hold && String(args[1]).includes('.removing-')) {
        removal.held = true
        return removal.hold.then(() => fs.rename(...args))
      }
      return fs.rename(...args)
    },
  }
})
import { PluginSupervisor } from '../src/main/plugins/supervisor/owner'
import {
  previousRunsProvenStopped,
  removeProvenRuns,
} from '../src/main/plugins/supervisor/recovery-proof'
import { SupervisorStorage } from '../src/main/plugins/supervisor/storage'
import { exitedRun, rebootCertificate, recordedRun } from './plugin-run-folders'
import type { DrainTrace } from '../src/main/plugins/supervisor/drain-trace'

// A run can't be proven stopped when its process record names a group whose number now belongs to
// another process and its birth can't be told apart; on Windows, when it records no job. (A run
// with no record, or whose group is gone, is proven directly; see plugin-owner-recovery.) Such a
// run is asked again at every start.
let stranger: ChildProcess
beforeAll(async () => {
  stranger = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    detached: true,
    stdio: 'ignore',
  })
  await once(stranger, 'spawn')
})
afterAll(() => {
  stranger.kill('SIGKILL')
})

describe('a plugin run whose stop cannot be proven', () => {
  let parent = '',
    root = '',
    run = ''
  let owner: PluginSupervisor | undefined
  afterEach(async () => {
    if (owner) {
      await owner.shutdown()
      await owner.closed
      owner = undefined
    }
    if (parent) await rm(parent, { recursive: true, force: true })
  }, 30_000)
  async function folder() {
    parent = await realpath(
      await mkdtemp(join(process.platform === 'win32' ? tmpdir() : '/tmp', 'fictional-unproven-')),
    )
    root = join(parent, 'plugins')
  }
  async function fixture(phase: 'accepting' | 'blocked' | 'draining') {
    await folder()
    const initial = await PluginSupervisor.start({ root, workspaceRoots: [] })
    await initial.shutdown()
    await initial.closed
    const storage = new SupervisorStorage(root, [], false)
    storage.write({ ...storage.read()!, phase })
    storage.close()
    run = await recordedRun(root, [[stranger.pid!, '0:a birth this number no longer has']])
  }
  const attempt = async () => {
    owner = await PluginSupervisor.start({
      root,
      workspaceRoots: [],
      recoverPrevious: () => previousRunsProvenStopped(root),
    })
    return owner
  }
  const refused = () => expect(attempt()).rejects.toMatchObject({ code: 'cleanup-pending' })
  const previousPhase = () => {
    const storage = new SupervisorStorage(root, [], false)
    try {
      return storage.read()!.phase
    } finally {
      storage.close()
    }
  }

  it.each(['accepting', 'blocked', 'draining'] as const)(
    'is refused at every start after a %s owner, and nothing is written about it',
    async (phase) => {
      await fixture(phase)
      await refused()
      await refused()
      // The previous owner's record stays as it was, so the next start asks again.
      expect(previousPhase()).toBe(phase)
      expect((await lstat(run)).isDirectory()).toBe(true)
      expect(await readdir(join(root, 'supervisor'))).not.toContain('reboot-proofs')
      expect(stranger.exitCode ?? stranger.signalCode).toBeNull()
    },
  )
  it('is proven at the next start once its exit receipt is there', async () => {
    await fixture('blocked')
    await refused()
    const record = JSON.parse(await readFile(join(run, 'process.json'), 'utf8'))
    await writeFile(join(run, 'exit.json'), JSON.stringify({ ...record, exited: true }))
    await attempt()
    await expect(lstat(run)).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('keeps an earlier build’s certificate until the run it names is removed, and takes none unpublished or misnamed', async () => {
    // A run that only the certificate proves must not lose it to one refused removal.
    await fixture('blocked')
    const runId = run.split(/[\\/]/).at(-1)!
    const certificate = await rebootCertificate(root, [runId])
    // Written whole but never published under its id, or lying under another id: neither proves
    // anything, as it never did.
    const certificates = join(root, 'supervisor/reboot-proofs/certificates')
    const text = await readFile(certificate, 'utf8')
    await writeFile(join(certificates, `.proof-${randomUUID()}`), text, { mode: 0o600 })
    await writeFile(join(certificates, `${randomUUID()}.json`), text, { mode: 0o600 })
    await rm(certificate)
    await refused()
    expect((await lstat(run)).isDirectory()).toBe(true)
    await rebootCertificate(root, [runId])
    removal.refuseOnce = true
    await refused()
    expect((await lstat(run)).isDirectory()).toBe(true)
    expect(await readdir(join(root, 'supervisor/reboot-proofs/certificates'))).toHaveLength(1)
    await attempt()
    await expect(lstat(run)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(lstat(join(root, 'supervisor/reboot-proofs'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
  })
  it('starts when the old proofs folder can’t be removed, and removes it at the next start', async () => {
    await folder()
    await rebootCertificate(root, [])
    removal.keepProofsOnce = true
    expect(await previousRunsProvenStopped(root)).toBe(true)
    expect((await lstat(join(root, 'supervisor/reboot-proofs'))).isDirectory()).toBe(true)
    expect(await previousRunsProvenStopped(root)).toBe(true)
    await expect(lstat(join(root, 'supervisor/reboot-proofs'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
  })
  it('the owner gives up its fence only after a run folder still being removed is gone', async () => {
    await folder()
    const trace: DrainTrace[] = []
    const closing = await PluginSupervisor.start({
      root,
      workspaceRoots: [],
      traceDrain: (event) => trace.push(event),
    })
    owner = closing
    const runs = join(root, 'host/runs')
    const proven = await exitedRun(runs)
    let release = () => {}
    removal.hold = new Promise<void>((done) => {
      release = done
    })
    try {
      void removeProvenRuns(root)
      await vi.waitFor(() => expect(removal.held).toBe(true))
      let closed = false
      void closing.closed.then(() => {
        closed = true
      })
      void closing.shutdown()
      const reached = (stage: DrainTrace['stage']) =>
        trace.some((event) => event.stage === stage && event.state === 'complete')
      await vi.waitFor(() => expect(reached('stopped-write')).toBe(true))
      for (let turn = 0; turn < 20; turn++) await new Promise((done) => setImmediate(done))
      expect(reached('closed')).toBe(false)
      expect(closed).toBe(false)
      release()
      await closing.closed
      expect(reached('closed')).toBe(true)
      expect(await readdir(runs)).not.toContain(proven)
    } finally {
      release()
      removal.hold = undefined
      removal.held = false
      owner = undefined
    }
  })
})
