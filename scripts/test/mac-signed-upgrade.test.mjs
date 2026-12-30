import { test } from 'vitest'
import { statePreserved } from '../lib/mac-update-test.mjs'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  lstatSync,
  mkdirSync,
  chmodSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  publicFeedUnchanged,
  computerSettingsKept,
  nativeRestartRecorded,
  fixturePermissions,
  permissionsKept,
  registriesKept,
  assertThreeWorkspaceStates,
} from '../mac-signed-upgrade-contract.mjs'

const source = 'a'.repeat(40),
  tree = 'b'.repeat(40)
test('the first speaking inventory may appear without replacing other workspace state', () => {
  const name = 'speaking.json'
  const bytes = (value) => Buffer.from(JSON.stringify(value))
  for (const inventory of [
    { before: ['chrome'], met: [] },
    {
      before: ['fictional-voice'],
      met: ['fictional-voice'],
      inUse: { id: 'fictional-voice', name: 'Fictional voice', note: '' },
    },
  ]) {
    statePreserved({}, { [name]: bytes(inventory) })
  }
  for (const inventory of [
    {},
    { before: [], met: [1] },
    { before: [], met: [], selected: null },
    { before: [], met: [], inUse: null },
    { before: [], met: [], inUse: { id: 'a', name: 'A', note: 1 } },
  ]) {
    assert.throws(() => statePreserved({}, { [name]: bytes(inventory) }), /State presence changed/)
  }
  assert.throws(
    () => statePreserved({}, { [name]: Buffer.from('{bad json') }),
    /State presence changed/,
  )
  assert.throws(
    () => statePreserved({}, { [name]: bytes({ before: ['x'.repeat(65536)], met: [] }) }),
    /State presence changed/,
  )

  const existing = { [name]: bytes({ before: ['fictional-voice'], met: [] }) }
  statePreserved(existing, existing)
  assert.throws(() => statePreserved(existing, {}), /State presence changed/)
  assert.throws(
    () => statePreserved(existing, { [name]: bytes({ before: [], met: [] }) }),
    /State bytes changed/,
  )
  assert.throws(
    () => statePreserved({}, { 'assistant.json': bytes({}) }),
    /State presence changed/,
  )
})

test('the upgrade keeps every prior computer setting and accepts valid new window placement', () => {
  const before = { updates: { checkAutomatically: false }, attention: { signals: false } }
  const place = { x: 10, y: 20, width: 1200, height: 840 }
  const bytes = (value) => Buffer.from(JSON.stringify(value))
  const kept = { ...before, windows: { '/fictional/Default': place } }
  const diffFile = join(mkdtempSync(join(tmpdir(), 'settings-diff-')), 'diff.json')
  computerSettingsKept(bytes(before), bytes(kept), diffFile)
  assert.deepEqual(JSON.parse(readFileSync(diffFile, 'utf8')), {
    changedFieldCount: 1,
    changedFields: [{ path: '/windows', change: 'added' }],
  })
  for (const filled of ['maximized', 'fullscreen'])
    computerSettingsKept(
      bytes(before),
      bytes({ ...before, windows: { '/fictional/Default': { ...place, filled } } }),
    )
  for (const after of [
    { ...before, updates: { checkAutomatically: true }, windows: { '/fictional/Default': place } },
    { updates: before.updates, windows: { '/fictional/Default': place } },
    { ...before, windows: { '/fictional/Default': { ...place, width: 0 } } },
    { ...before, windows: { '/fictional/Default': { ...place, extra: 1 } } },
    { ...before, windows: { '/fictional/Default': { ...place, filled: 'half' } } },
    { ...before, windows: { '/fictional/Default': null } },
    { ...before, windows: {} },
    { ...before, other: true, windows: { '/fictional/Default': place } },
  ])
    assert.throws(() => computerSettingsKept(bytes(before), bytes(after)))
  assert.throws(() => computerSettingsKept(bytes(before), Buffer.from('{bad json')))
})

test('a predecessor that already keeps window places may see them move, and gain workspaces, but not lose one', () => {
  const place = { x: 10, y: 20, width: 1200, height: 840 }
  const base = { updates: { checkAutomatically: false } }
  const before = { ...base, windows: { '/fictional/A': place, '/fictional/B': place } }
  const bytes = (value) => Buffer.from(JSON.stringify(value))
  const moved = { ...place, y: 44, width: 1100, height: 800 }
  computerSettingsKept(
    bytes(before),
    bytes({
      ...base,
      windows: { '/fictional/A': moved, '/fictional/B': place, '/fictional/C': place },
    }),
  )
  for (const after of [
    { ...base, windows: { '/fictional/A': moved } },
    { ...base },
    { ...base, windows: { '/fictional/A': { ...moved, width: 0 }, '/fictional/B': place } },
    { ...base, windows: { '/fictional/A': moved, '/fictional/B': place }, other: true },
    { updates: { checkAutomatically: true }, windows: before.windows },
  ])
    assert.throws(() => computerSettingsKept(bytes(before), bytes(after)))
})
test('the installed public feed remains public rather than rewritten to a sandbox', () => {
  publicFeedUnchanged(
    "owner: brocrew\nrepo: brocrew\nprovider: github\nupdaterCacheDirName: '@brobot2desktop-updater'\n",
  )
  for (const text of [
    'provider: generic\nurl: http://127.0.0.1/\n',
    'owner: brocrew\nrepo: sandbox\nprovider: github\n',
    'owner: brocrew\nrepo: brocrew\nprovider: github\nprivate: true\n',
  ])
    assert.throws(() => publicFeedUnchanged(text))
})
test('native restart requires its install choice and every successful drain step', () => {
  const choice = 'updates: restarting to install 0.2.24'
  const steps = [
    'close its sessions',
    'keep its unsent drafts',
    'drain its archive work',
    'close its database',
  ]
  const drain = ['BroCrew shut down in 226ms', ...steps].join('\n')

  const updateNow = {
    executable: '/Applications/BroCrew.app/Contents/MacOS/BroCrew',
    folder: '/fixture/Default',
    recorded: {
      executable: '/Applications/BroCrew.app/Contents/MacOS/BroCrew',
      version: '0.2.24',
      folders: ['/fixture/Default'],
    },
  }
  nativeRestartRecorded('updates: 0.2.24 is ready: restart to update', drain, '0.2.24', updateNow)
  for (const recorded of [
    undefined,
    null,
    {},
    { ...updateNow.recorded, version: '0.2.25' },
    { ...updateNow.recorded, executable: '/other/BroCrew' },
    { ...updateNow.recorded, folders: ['/other/Workspace'] },
    { ...updateNow.recorded, folders: ['/fixture/Default', '/other/Workspace'] },
  ])
    assert.throws(() => nativeRestartRecorded(choice, drain, '0.2.24', { ...updateNow, recorded }))
  for (const step of steps) {
    assert.throws(() => nativeRestartRecorded('', drain.replace(step, ''), '0.2.24', updateNow))
    assert.throws(() =>
      nativeRestartRecorded(
        '',
        `${drain}\nBroCrew failed to ${step}: fictional`,
        '0.2.24',
        updateNow,
      ),
    )
  }
  assert.throws(() => nativeRestartRecorded('', steps.join('\n'), '0.2.24', updateNow))
  nativeRestartRecorded(choice, drain, '0.2.24')
  for (const [stdout, stderr, version] of [
    ['', drain, '0.2.24'],
    [choice, '', '0.2.24'],
    [choice, drain, '0.2.25'],
    ['', `${choice}\n${drain}`, '0.2.24'],
    [`${choice}\n${drain}`, '', '0.2.24'],
    [choice, steps.join('\n'), '0.2.24'],
  ])
    assert.throws(() => nativeRestartRecorded(stdout, stderr, version))
  for (const step of steps) {
    assert.throws(() => nativeRestartRecorded(choice, drain.replace(step, ''), '0.2.24'))
    assert.throws(() =>
      nativeRestartRecorded(
        choice,
        `${drain}\nBroCrew failed to ${step}: fictional failure`,
        '0.2.24',
      ),
    )
  }
})

test('persistent fixture permissions include nested skill files and ignore transient database journals', () => {
  const folder = mkdtempSync(join(tmpdir(), 'signed-upgrade-modes-'))
  try {
    mkdirSync(join(folder, 'skills'))
    writeFileSync(join(folder, 'skills', 'run.sh'), 'echo fictional\n', { mode: 0o700 })
    writeFileSync(join(folder, 'brobot2.sqlite'), 'fictional db', { mode: 0o600 })
    writeFileSync(join(folder, 'api-keys.json'), 'fictional key file', { mode: 0o600 })
    const before = fixturePermissions(folder)
    writeFileSync(join(folder, 'brobot2.sqlite-wal'), 'transient')
    const withJournal = fixturePermissions(folder)
    permissionsKept(before, withJournal)
    assert.ok(!withJournal.some((entry) => entry.path === 'brobot2.sqlite-wal'))
    for (const [path, posixMode, error] of [
      ['api-keys.json', 0o600, /permissions changed: api-keys.json/],
      ['skills/run.sh', 0o700, /permissions changed: skills\/run.sh/],
    ]) {
      const file = join(folder, path)
      const entry = before.find((one) => one.path === path)
      const mode = lstatSync(file).mode & 0o777
      const facts = JSON.stringify({ platform: process.platform, path, mode, entry, before })
      assert.ok(entry, facts)
      assert.equal(entry.directory, false, facts)
      assert.equal(entry.mode, mode, facts)
      if (process.platform === 'win32') assert.equal(mode & 0o200, 0o200, facts)
      else assert.equal(mode, posixMode, facts)
      const bytes = readFileSync(file)
      try {
        chmodSync(file, 0o400)
        const after = fixturePermissions(folder)
        const changed = after.find((one) => one.path === path)
        const readOnlyMode = lstatSync(file).mode & 0o777
        const changedFacts = JSON.stringify({
          platform: process.platform,
          entry,
          changed,
          readOnlyMode,
        })
        assert.ok(changed, changedFacts)
        assert.equal(changed.mode, readOnlyMode, changedFacts)
        if (process.platform === 'win32') assert.equal(readOnlyMode & 0o200, 0, changedFacts)
        else assert.equal(readOnlyMode, 0o400, changedFacts)
        assert.deepEqual(readFileSync(file), bytes)
        assert.throws(() => permissionsKept(before, after), error, changedFacts)
      } finally {
        chmodSync(file, entry.mode)
      }
      permissionsKept(before, fixturePermissions(folder))
      assert.deepEqual(readFileSync(file), bytes)
    }
    assert.equal(readFileSync(join(folder, 'brobot2.sqlite'), 'utf8'), 'fictional db')
  } finally {
    rmSync(folder, { recursive: true })
  }
})

test('all three workspace registry entries survive, allowing only their last-opened timestamps to change', () => {
  const paths = ['/fixture/Default', '/fixture/WorkspaceA', '/fixture/WorkspaceB']
  const before = {
    version: 1,
    workspaces: paths.map((path, index) => ({
      path,
      name: path.split('/').at(-1),
      lastOpenedAt: index,
    })),
  }
  const after = structuredClone(before)
  after.workspaces.reverse().forEach((row) => (row.lastOpenedAt = 100))
  registriesKept(before, after, paths)
  for (const edit of [
    (book) => book.workspaces.pop(),
    (book) => (book.workspaces[0].name = 'changed'),
    (book) => book.workspaces.push({ ...book.workspaces[0] }),
  ]) {
    const changed = structuredClone(after)
    edit(changed)
    assert.throws(() => registriesKept(before, changed, paths))
  }
})

test('three running workspaces require distinct paths/PIDs and the exact shared executable/version/source', () => {
  const app = '/Applications/BroCrew.app'
  const expected = ['Default', 'WorkspaceA', 'WorkspaceB'].map((name) => ({
    name,
    data: `/fixture/${name}`,
  }))
  const records = expected.map((one, index) => ({
    name: one.name,
    path: one.data,
    pid: index + 100,
    command: `${app}/Contents/MacOS/BroCrew --user-data-dir=${one.data}`,
    source,
    dirty: false,
    version: '0.2.12',
  }))
  assertThreeWorkspaceStates(records, expected, app, '0.2.12', source)
  for (const change of [
    (rows) => rows.pop(),
    (rows) => (rows[2].pid = rows[0].pid),
    (rows) => (rows[2].path = rows[0].path),
    (rows) => (rows[2].version = '0.2.11'),
    (rows) => (rows[2].command = '/other/BroCrew'),
    (rows) => (rows[2].source = tree),
    (rows) => (rows[2].dirty = true),
    (rows) => delete rows[2].dirty,
  ]) {
    const bad = structuredClone(records)
    change(bad)
    assert.throws(() => assertThreeWorkspaceStates(bad, expected, app, '0.2.12', source))
  }
})

test('pre-existing native transcript permissions must survive even when content can append', () => {
  const folder = mkdtempSync(join(tmpdir(), 'signed-upgrade-native-modes-'))
  try {
    mkdirSync(join(folder, 'sessions'))
    writeFileSync(join(folder, 'sessions', 'fictional.jsonl'), 'fictional native bytes', {
      mode: 0o600,
    })
    const names = ['sessions/fictional.jsonl']
    const before = fixturePermissions(folder, names)
    writeFileSync(join(folder, names[0]), 'fictional native bytes plus a new turn')
    permissionsKept(before, fixturePermissions(folder, names))
    chmodSync(join(folder, names[0]), 0o400)
    assert.throws(() => permissionsKept(before, fixturePermissions(folder, names)))
  } finally {
    rmSync(folder, { recursive: true })
  }
})
