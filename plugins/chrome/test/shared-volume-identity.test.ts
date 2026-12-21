import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { createSharedProfileStore } from '../src/profiles/sharedStore.js'
import { createProfileStore } from '../src/profiles/store.js'
import { removeTempHomes } from '../../shared/test/remove-temp-home.js'

const roots: string[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  await removeTempHomes(roots.splice(0))
})
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fictional-volume-'))
  roots.push(root)
  const home = path.join(root, 'local'),
    shared = path.join(root, 'shared')
  fs.mkdirSync(home, { mode: 0o700 })
  fs.mkdirSync(shared, { mode: 0o700 })
  let volume = 'apfs:11111111-1111-4111-8111-111111111111'
  const open = (over = {}) =>
    createSharedProfileStore({
      home,
      shared,
      workspaceId: 'alpha',
      workspaceLabel: 'alpha',
      chromeState: () => 'ended',
      readVolumeIdentity: () => volume,
      ...over,
    })
  const file = path.join(shared, 'registry.json')
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'))
  const edit = (change: (record: ReturnType<typeof read>) => void) => {
    const record = read()
    change(record)
    fs.writeFileSync(file, JSON.stringify(record))
  }
  open().create('fern', 'panel')
  return {
    root,
    home,
    shared,
    open,
    file,
    read,
    edit,
    volume: (value: string) => {
      volume = value
    },
  }
}
it('enrols a persistent volume and automatically survives later device renumbering', () => {
  const f = fixture()
  expect(f.read().profiles[0].directory.volume).toBe('apfs:11111111-1111-4111-8111-111111111111')
  f.edit((r) => {
    r.profiles[0].directory.dev = '999999999'
  })
  expect(f.open().get('fern')?.enabled).toBe(true)
  f.open().shared.acquire('fern').release()
})
it('legacy anchorless record on a renumbered or cloned volume is rebound and logged once', () => {
  const f = fixture()
  f.edit((r) => {
    const id = r.profiles[0].directory
    r.profiles[0].directory = { dev: '999999999', ino: id.ino }
  })
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  expect(f.open().get('fern')?.enabled).toBe(true)
  expect(warn).toHaveBeenCalledWith('rebound after device renumbering')
  expect(f.read().profiles[0].directory.volume).toBeTruthy()
  warn.mockClear()
  expect(f.open().get('fern')?.enabled).toBe(true)
  expect(warn).not.toHaveBeenCalled()
})
it.each(
  ['inode', 'type', 'birthtime', 'volume', 'replacement', 'symlink'].filter(
    (change) => change !== 'mode' || process.platform !== 'win32',
  ),
)('refuses %s and preserves the record', (change) => {
  const f = fixture(),
    dir = path.join(f.shared, 'profiles/fern')
  if (change === 'inode')
    f.edit((r) => {
      r.profiles[0].directory.ino = '999999999'
    })
  if (change === 'type')
    f.edit((r) => {
      r.profiles[0].directory.type = 'file'
    })
  if (change === 'birthtime')
    f.edit((r) => {
      r.profiles[0].directory.birthtime = '1'
    })
  if (change === 'volume') f.volume('apfs:22222222-2222-4222-8222-222222222222')
  if (change === 'replacement' || change === 'symlink') {
    const saved = path.join(f.root, 'saved')
    fs.renameSync(dir, saved)
    if (change === 'replacement') fs.mkdirSync(dir, { mode: 0o700 })
    else fs.symlinkSync(saved, dir, 'dir')
  }
  const before = JSON.stringify(f.read().profiles[0])
  let store: ReturnType<typeof f.open> | undefined
  try {
    store = f.open()
  } catch (error) {
    expect(String(error)).toMatch(/identity|unavailable/i)
  }
  if (store) {
    if (change === 'symlink') expect(() => store!.get('fern')).toThrow()
    else expect(store.get('fern')?.enabled).toBe(false)
    expect(() => store.shared.acquire('fern')).toThrow()
  }
  expect(JSON.stringify(f.read().profiles[0])).toBe(before)
})
it('rebinds directory, migrated source and owner home together without touching signed-in data', () => {
  const f = fixture()
  const local = createProfileStore({ home: f.home })
  local.create('moss', 'panel')
  const original = local.dirOf('moss')
  fs.writeFileSync(path.join(original, 'fictional-sign-in'), 'fictional account')
  const store = f.open({ migrationApproved: true })
  const name = store.list().find((p) => p.name === 'moss')!.name
  f.edit((r) => {
    const p = r.profiles.find((p: { name: string }) => p.name === name)
    for (const id of [p.directory, p.migration.source, p.migration.home]) {
      const ino = id.ino
      for (const key of Object.keys(id)) delete id[key]
      Object.assign(id, { dev: '999999999', ino })
    }
  })
  const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const restored = f.open()
  restored.setFlags(name, { enabled: true })
  expect(restored.shared.restoreName('moss')).toBe(name)
  expect(fs.readFileSync(path.join(restored.dirOf(name), 'fictional-sign-in'), 'utf8')).toBe(
    'fictional account',
  )
  const p = f.read().profiles.find((p: { name: string }) => p.name === name)
  for (const id of [p.directory, p.migration.source, p.migration.home])
    expect(id.volume).toBe('apfs:11111111-1111-4111-8111-111111111111')
  expect(log).toHaveBeenCalledTimes(3)
})
it.skipIf(process.platform === 'win32')(
  'accepts a legacy directory after a permission-only change',
  () => {
    const f = fixture()
    f.edit((r) => {
      r.profiles[0].directory = { dev: '999999999', ino: r.profiles[0].directory.ino }
    })
    const dir = path.join(f.shared, 'profiles/fern')
    fs.chmodSync(dir, 0o755)
    expect(f.open().get('fern')?.enabled).toBe(true)
    expect(fs.statSync(dir).mode & 0o777).toBe(0o755)
  },
)
it('a Windows serial change is refused even for an anchorless legacy record', () => {
  const f = fixture()
  f.edit((r) => {
    r.profiles[0].directory = { dev: '999999999', ino: r.profiles[0].directory.ino }
  })
  const open = f.open({ readVolumeIdentity: (_path: string, dev: string) => `winvol:${dev}` })
  expect(open.get('fern')?.enabled).toBe(false)
  expect(() => open.shared.acquire('fern')).toThrow()
})
it.skipIf(process.platform === 'win32')(
  'accepts an unchanged migration home after its permissions change',
  () => {
    const f = fixture()
    createProfileStore({ home: f.home }).create('moss', 'panel')
    f.open({ migrationApproved: true })
    fs.chmodSync(f.home, 0o755)
    const before = JSON.stringify(f.read().profiles)
    expect(() => f.open()).not.toThrow()
    expect(() => f.open()).not.toThrow()
    expect(fs.statSync(f.home).mode & 0o777).toBe(0o755)
    expect(JSON.stringify(f.read().profiles)).toBe(before)
  },
)
it('accepts legacy owner metadata without using it as admission', () => {
  const f = fixture(),
    dir = path.join(f.shared, 'profiles/fern')
  f.edit((r) => {
    r.profiles[0].directory = { dev: '999999999', ino: r.profiles[0].directory.ino }
  })
  const stat = fs.lstatSync
  vi.spyOn(fs, 'lstatSync').mockImplementation(((
    target: fs.PathLike,
    options?: { bigint?: boolean },
  ) => {
    const s = stat(target, options as { bigint: true })
    if (String(target) !== dir || !options?.bigint) return s
    return Object.assign(Object.create(Object.getPrototypeOf(s)), s, { uid: 999999999n })
  }) as typeof fs.lstatSync)
  const store = f.open()
  expect(store.get('fern')?.enabled).toBe(true)
  store.shared.acquire('fern').release()
})
it('never publishes a rebind when a directory changes during native observation', () => {
  const f = fixture(),
    dir = path.join(f.shared, 'profiles/fern')
  f.edit((r) => {
    r.profiles[0].directory.dev = '999999999'
  })
  const before = JSON.stringify(f.read().profiles[0])
  let changed = false
  const store = f.open({
    readVolumeIdentity: (target: string) => {
      if (target === dir && !changed) {
        changed = true
        fs.renameSync(dir, path.join(f.root, 'original'))
        fs.mkdirSync(dir, { mode: 0o700 })
      }
      return 'apfs:11111111-1111-4111-8111-111111111111'
    },
  })
  expect(changed).toBe(true)
  expect(store.get('fern')?.enabled).toBe(false)
  expect(JSON.stringify(f.read().profiles[0])).toBe(before)
})
it.each(['anchored-volume', 'different-disk-home'])(
  'a refused legacy migration still reserves local access and suppresses duplicate migration: %s',
  (change) => {
    const f = fixture()
    const local = createProfileStore({ home: f.home })
    local.create('moss', 'panel')
    local.setFlags('moss', { enabled: true })
    const source = local.dirOf('moss')
    fs.writeFileSync(path.join(source, 'fictional-sign-in'), 'fictional account')
    expect(() =>
      f.open({
        migrationApproved: true,
        checkpoint: (phase: string) => {
          if (phase === 'reserved') throw new Error('fictional stopped owner')
        },
      }),
    ).toThrow('fictional stopped owner')
    f.edit((r) => {
      const p = r.profiles.find((p: { migratedFrom?: string }) => p.migratedFrom === 'moss')
      for (const id of [p.directory, p.migration.source, p.migration.home]) {
        const ino = id.ino
        for (const key of Object.keys(id)) delete id[key]
        Object.assign(id, { dev: '999999999', ino })
      }
      if (change === 'anchored-volume')
        p.migration.home.volume = 'apfs:22222222-2222-4222-8222-222222222222'
      if (change === 'different-disk-home') {
        p.migration.error = 'different-disk'
        p.migration.home.ino = '999999998'
      }
    })
    const store = f.open()
    const alias = store.list().find((p) => p.name.startsWith('local-'))!.name
    expect(store.get(alias)?.enabled).toBe(false)
    expect(() => store.dirOf(alias)).toThrow(/reserved/)
    expect(() => store.shared.authorization(alias)).toThrow(/reserved/)
    expect(() => store.shared.acquire(alias)).toThrow(/reserved/)
    f.open({ migrationApproved: true, ownerState: () => 'gone' })
    expect(
      f.read().profiles.filter((p: { migratedFrom?: string }) => p.migratedFrom === 'moss'),
    ).toHaveLength(1)
    expect(fs.readFileSync(path.join(source, 'fictional-sign-in'), 'utf8')).toBe(
      'fictional account',
    )
  },
)

it('observes each volume once per plugin run; a changed volume is refused at the next start', () => {
  const f = fixture()
  let volume = 'apfs:11111111-1111-4111-8111-111111111111'
  const lookups = vi.fn(() => volume)
  const store = f.open({ readVolumeIdentity: lookups })
  const atStart = lookups.mock.calls.length
  for (let i = 0; i < 20; i++) {
    expect(store.get('fern')?.enabled).toBe(true)
    expect(store.shared.admission('fern').profile.enabled).toBe(true)
    expect(store.shared.identity('fern')).toBeTruthy()
    store.shared.withDiskAccess('fern', false, () => store.dirOf('fern'))
  }
  // Before: every public operation looked the volume up again (a synchronous osascript on a Mac).
  expect(lookups.mock.calls.length).toBe(atStart)
  const before = JSON.stringify(f.read().profiles[0])
  volume = 'apfs:22222222-2222-4222-8222-222222222222'
  // The accepted gap: a different volume keeping the same device number, inode and birth time
  // is not noticed while the plugin runs.
  expect(store.shared.admission('fern').profile.enabled).toBe(true)
  const seen = lookups.mock.calls.length
  const restarted = f.open({ readVolumeIdentity: lookups })
  expect(lookups.mock.calls.length).toBeGreaterThan(seen)
  expect(restarted.get('fern')?.enabled).toBe(false)
  expect(() => restarted.shared.admission('fern')).toThrow(/reserved/)
  expect(() => restarted.shared.acquire('fern')).toThrow(/reserved/)
  expect(JSON.stringify(f.read().profiles[0])).toBe(before)
})
it('ignores historical uid and mode fields while retaining profile identity', () => {
  const f = fixture()
  f.edit((r) => {
    r.profiles[0].directory.uid = '999999999'
    r.profiles[0].directory.mode = '16895'
  })
  const store = f.open()
  expect(store.get('fern')?.enabled).toBe(true)
  store.shared.acquire('fern').release()
})
it('a new device number is looked up afresh and refused; a failed lookup is tried again', () => {
  const f = fixture()
  const dir = path.join(f.shared, 'profiles/fern')
  const devs: string[] = []
  let fail = true
  const store = f.open({
    readVolumeIdentity: (_path: string, dev: string) => {
      devs.push(dev)
      if (dev === '999999999' && fail) throw new Error('Volume identity unavailable')
      return 'apfs:11111111-1111-4111-8111-111111111111'
    },
  })
  expect(store.get('fern')?.enabled).toBe(true)
  const stat = fs.lstatSync
  vi.spyOn(fs, 'lstatSync').mockImplementation(((
    target: fs.PathLike,
    options?: { bigint?: boolean },
  ) => {
    const s = stat(target, options as { bigint: true })
    if (String(target) !== dir || !options?.bigint) return s
    return Object.assign(Object.create(Object.getPrototypeOf(s)), s, { dev: 999999999n })
  }) as typeof fs.lstatSync)
  expect(() => store.shared.admission('fern')).toThrow()
  expect(devs.filter((d) => d === '999999999')).toHaveLength(1)
  fail = false
  expect(() => store.shared.admission('fern')).toThrow(/reserved/)
  expect(devs.filter((d) => d === '999999999')).toHaveLength(2)
})
it("enrollment's final check observes the volume afresh", () => {
  const f = fixture()
  f.edit((r) => {
    r.profiles[0].directory = { dev: '999999999', ino: r.profiles[0].directory.ino }
  })
  const paths: string[] = []
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  f.open({
    readVolumeIdentity: (target: string) => {
      paths.push(target)
      return 'apfs:11111111-1111-4111-8111-111111111111'
    },
  })
  expect(warn).toHaveBeenCalledWith('rebound after device renumbering')
  // The first lookup is the home folder's; the final pass after enrollment's clear looks again.
  expect(paths.length).toBeGreaterThanOrEqual(2)
  expect(paths).toContain(path.join(f.shared, 'profiles/fern'))
})
