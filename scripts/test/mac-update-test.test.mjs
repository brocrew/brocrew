import { test } from 'vitest'
import assert from 'node:assert/strict'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { finished } from 'node:stream/promises'
import {
  assertHostedMac,
  assertOwnedProcess,
  dataPreserved,
  diskImageFrom,
  hash,
  nativeTranscriptsPresent,
  packageOfAsar,
  packagedRegistryFile,
  recoveryOrder,
  statePreserved,
  startLocalModelTurn,
  localModelTurnFacts,
  stateBytes,
  stateSummary,
  verifyCheckpoint,
  CHECKPOINT_LINE,
  READY_LINE,
  STATE_FILES,
} from '../lib/mac-update-test.mjs'
import { rememberWorkspace, workspaceListFile } from '../../apps/desktop/src/main/workspaces.ts'
import { ordinarySkillTree } from '../../apps/desktop/src/main/skills/ordinary-tree.ts'

import { SCRIPTED_MODEL, codexConfigFor } from '../lib/update-rehearsal-app.mjs'

const runner = {
  GITHUB_ACTIONS: 'true',
  RUNNER_ENVIRONMENT: 'github-hosted',
  GITHUB_REPOSITORY: 'brocrew/brocrew',
  GITHUB_RUN_ID: '123',
}
test('only the named hosted arm64 Mac runner is eligible', () => {
  assert.doesNotThrow(() => assertHostedMac(runner, 'darwin', 'arm64'))
  for (const env of [
    {},
    { ...runner, RUNNER_ENVIRONMENT: 'self-hosted' },
    { ...runner, GITHUB_REPOSITORY: 'other/repo' },
  ])
    assert.throws(() => assertHostedMac(env, 'darwin', 'arm64'))
  assert.throws(() => assertHostedMac(runner, 'linux', 'arm64'))
  assert.throws(() => assertHostedMac(runner, 'darwin', 'x64'))
})

const digest = Buffer.alloc(64, 1).toString('base64')
const feed = (name = 'BroCrew-0.0.99-arm64.dmg') =>
  `version: 0.0.99\nfiles:\n  - url: ${name}\n    sha512: ${digest}\n    size: 123\n`
test('selects the DMG hash and byte count from the matching feed', () => {
  assert.deepEqual(diskImageFrom(feed(), '0.0.99'), {
    version: '0.0.99',
    url: 'BroCrew-0.0.99-arm64.dmg',
    sha512: digest,
    size: 123,
  })
})
for (const [title, content] of [
  ['wrong release', feed().replace('version: 0.0.99', 'version: 0.0.98')],
  ['path traversal', feed('../bad.dmg')],
  ['query', feed('bad.dmg?other')],
  ['missing bytes', feed().replace('    size: 123\n', '')],
  ['missing hash', feed().replace(digest, 'broken')],
  ['two disk images', feed() + `  - url: other.dmg\n    sha512: ${digest}\n    size: 123\n`],
])
  test(`refuses ${title}`, () => assert.throws(() => diskImageFrom(content, '0.0.99')))

test('never signals a reused PID, changed command, hidden launch or unrelated app', () => {
  const app = '/Applications/BroCrew.app'
  const process = {
    pid: 123,
    started: 'Wed Oct 7 10:00:00 2026',
    command: `${app}/Contents/MacOS/BroCrew --remote-debugging-address=127.0.0.1 --remote-debugging-port=9339`,
  }
  assert.doesNotThrow(() => assertOwnedProcess(process, { ...process }, app, 9339))
  for (const current of [
    null,
    { ...process, pid: 124 },
    { ...process, started: 'later' },
    { ...process, command: process.command + ' --brobot-hidden' },
  ])
    assert.throws(() => assertOwnedProcess(process, current, app, 9339))
  assert.throws(() => assertOwnedProcess(process, process, '/Applications/Other.app', 9339))
})

test('requires checked-copy evidence before READY and no duplicate on second start', () => {
  assert.deepEqual(recoveryOrder(`${CHECKPOINT_LINE}\n${READY_LINE}\n`, { checkpoint: true }), {
    readyLine: 1,
    checkedCopyLines: [0],
  })
  assert.doesNotThrow(() => recoveryOrder(READY_LINE, { checkpoint: false }))
  for (const log of [
    '',
    `${READY_LINE}\n${CHECKPOINT_LINE}`,
    `${CHECKPOINT_LINE}\n${CHECKPOINT_LINE}\n${READY_LINE}`,
    `BroCrew did not start.\n${READY_LINE}`,
    `diagnostic: expected ${CHECKPOINT_LINE}\ndiagnostic: expected ${READY_LINE}`,
    `${CHECKPOINT_LINE}\n"${READY_LINE}"`,
    `${CHECKPOINT_LINE}\n${READY_LINE}\n${READY_LINE}`,
  ])
    assert.throws(() => recoveryOrder(log, { checkpoint: true }))
  assert.throws(() => recoveryOrder(`${CHECKPOINT_LINE}\n${READY_LINE}`, { checkpoint: false }))
})

const baseline = () => ({
  provider_session: [
    { id: 's1', cwd: '/fictional', updated_at: 1, status: 'ended' },
    { id: 's2', cwd: '/fictional', updated_at: 1, status: 'ended' },
  ],
  events: [{ id: 'e1', session_id: 's1', payload: '{"text":"café ☕"}' }],
  migrations: [{ id: 1, hash: 'lineage', created_at: 42 }],
})
test('preserves full payloads with explicit startup metadata allowance', () => {
  const before = baseline(),
    after = structuredClone(before)
  after.provider_session[0].updated_at++
  after.provider_session[0].status = 'idle'
  assert.doesNotThrow(() => dataPreserved(before, after))
  for (const mutate of [
    (s) => {
      s.events[0].payload = '{"text":"café ☕","changed":true}'
    },
    (s) => {
      s.provider_session[0].cwd = '/other'
    },
    (s) => {
      s.events = []
    },
    (s) => {
      s.migrations = []
    },
  ]) {
    const damaged = structuredClone(before)
    mutate(damaged)
    assert.throws(() => dataPreserved(before, damaged))
  }
  assert.throws(() => dataPreserved({ ...before, events: [] }, after))
  const appended = structuredClone(before)
  appended.events.push({ id: 'e2', payload: 'new completion' })
  assert.throws(() => dataPreserved(before, appended))
  assert.doesNotThrow(() => dataPreserved(before, appended, { allowAppended: true }))
  const missing = structuredClone(before)
  missing.events = []
  assert.throws(() => dataPreserved(before, missing, { allowAppended: true }))
})

test('keeps both present and absent workspace state files', () => {
  const before = { 'drafts.json': Buffer.from('fictional draft') }
  assert.doesNotThrow(() => statePreserved(before, { ...before }))
  assert.throws(() => statePreserved(before, {}))
  assert.throws(() => statePreserved(before, { ...before, 'workspaces.json': Buffer.from('{}') }))
  assert.throws(() => statePreserved(before, { 'drafts.json': Buffer.from('changed') }))
})

function skillFixture(folder) {
  mkdirSync(join(folder, 'skills', 'café', 'empty'), { recursive: true })
  mkdirSync(join(folder, 'skills', 'café', 'scripts'))
  mkdirSync(join(folder, 'skills-off', 'retained'), { recursive: true })
  writeFileSync(join(folder, 'skills', 'café', 'SKILL.md'), 'Fictional café ☕')
  writeFileSync(join(folder, 'skills', 'café', 'scripts', 'run.sh'), '#!/bin/sh\nexit 0\n')
  chmodSync(join(folder, 'skills', 'café', 'scripts', 'run.sh'), 0o700)
  writeFileSync(join(folder, 'skills-off', 'retained', 'data.bin'), Buffer.from([0, 255, 1]))
  writeFileSync(join(folder, 'drafts.json'), '{"drafts":[]}')
}

test('captures both skill trees by content and detects edits, removals, additions and moves', () => {
  const root = mkdtempSync(join(tmpdir(), 'mac-state-trees-'))
  try {
    const original = join(root, 'original')
    skillFixture(original)
    const before = stateBytes(original)
    const listing = JSON.parse(before.skills).entries
    assert.deepEqual(
      listing.map((one) => one.path),
      ['café', 'café/SKILL.md', 'café/empty', 'café/scripts', 'café/scripts/run.sh'],
    )
    if (process.platform !== 'win32')
      assert.equal(listing.find((one) => one.path.endsWith('run.sh')).executable, true)
    assert.equal(before['skills-conversion.json'], undefined)
    const copy = join(root, 'copy')
    cpSync(original, copy, { recursive: true })
    assert.doesNotThrow(() => statePreserved(before, stateBytes(copy)))
    // Recreating a file changes filesystem identity, but leaves the same sorted content evidence.
    const doc = join(copy, 'skills', 'café', 'SKILL.md')
    rmSync(doc)
    writeFileSync(doc, 'Fictional café ☕')
    statePreserved(before, stateBytes(copy))
    const mutations = [
      () => writeFileSync(doc, 'Changed fictional skill'),
      () => rmSync(join(copy, 'skills-off', 'retained', 'data.bin')),
      () => writeFileSync(join(copy, 'skills', 'café', 'new'), 'new supporting file'),
      () =>
        renameSync(join(copy, 'skills', 'café', 'empty'), join(copy, 'skills', 'café', 'moved')),
      () => rmSync(join(copy, 'skills'), { recursive: true }),
    ]
    if (process.platform !== 'win32')
      mutations.push(() => chmodSync(join(copy, 'skills', 'café', 'scripts', 'run.sh'), 0o600))
    for (const mutate of mutations) {
      rmSync(copy, { recursive: true })
      cpSync(original, copy, { recursive: true })
      mutate()
      assert.throws(() => statePreserved(before, stateBytes(copy)))
    }
    rmSync(join(original, 'skills-off'), { recursive: true })
    mkdirSync(join(original, 'skills-off'))
    const empty = stateBytes(original)
    assert.deepEqual(JSON.parse(empty['skills-off']).entries, [])
    rmSync(join(original, 'skills-off'), { recursive: true })
    assert.throws(() => statePreserved(empty, stateBytes(original)))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('refuses state symlinks, including broken links, at the root and inside trees', () => {
  for (const [parts, type] of [
    [['skills', 'café', 'linked'], 'dir'],
    [['skills-off'], 'dir'],
    [['drafts.json'], 'file'],
  ]) {
    const root = mkdtempSync(join(tmpdir(), 'mac-state-links-'))
    try {
      skillFixture(root)
      assert.doesNotThrow(() => stateBytes(root))
      const path = join(root, ...parts)
      rmSync(path, { recursive: true, force: true })
      symlinkSync(join(root, 'missing-target'), path, type)
      assert.throws(() => stateBytes(root), /link/)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
  const root = mkdtempSync(join(tmpdir(), 'mac-state-not-folder-'))
  try {
    skillFixture(root)
    assert.doesNotThrow(() => stateBytes(root))
    rmSync(join(root, 'skills-off'), { recursive: true })
    writeFileSync(join(root, 'skills-off'), 'A tree replaced by a file')
    assert.throws(() => stateBytes(root), /folder/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('Mac evidence and recovery verification use the recovery writer tree digest', async () => {
  const root = mkdtempSync(join(tmpdir(), 'mac-checkpoint-trees-'))
  try {
    skillFixture(root)
    const state = stateBytes(root)
    const { manifest, files, expected } = checkpoint()
    // Obtain manifest values from the production reader, independently of the harness helper.
    for (const name of ['skills', 'skills-off']) {
      const { bytes, sha256 } = await ordinarySkillTree(join(root, name))
      Object.assign(
        manifest.files.find((one) => one.name === name),
        { present: true, bytes, sha256 },
      )
      assert.deepEqual(stateSummary(state)[name], { bytes, sha256 })
      files[name] = state[name]
      expected.state[name] = state[name]
    }
    assert.doesNotThrow(() => verifyCheckpoint(manifest, files, expected))
    for (const name of ['skills', 'skills-off']) {
      assert.throws(() => verifyCheckpoint(manifest, { ...files, [name]: undefined }, expected))
      const changed = structuredClone(manifest)
      changed.files.find((one) => one.name === name).bytes++
      assert.throws(() => verifyCheckpoint(changed, files, expected))
    }
    writeFileSync(join(root, 'skills-off', 'retained', 'data.bin'), Buffer.from([0, 254, 1]))
    const damaged = stateBytes(root)
    assert.throws(() =>
      verifyCheckpoint(manifest, { ...files, 'skills-off': damaged['skills-off'] }, expected),
    )
    const now = await ordinarySkillTree(join(root, 'skills-off'))
    Object.assign(
      manifest.files.find((one) => one.name === 'skills-off'),
      {
        bytes: now.bytes,
        sha256: now.sha256,
      },
    )
    // A self-consistent copy of the wrong tree must still fail against A's baseline.
    assert.throws(() =>
      verifyCheckpoint(manifest, { ...files, 'skills-off': damaged['skills-off'] }, expected),
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('requires the native log of each recorded conversation rather than unrelated JSONL fixtures', () => {
  const snapshot = {
    provider_session: [
      {
        id: 'first',
        external_ref: JSON.stringify({ provider: 'codex', sessionId: 'native-first' }),
      },
      {
        id: 'second',
        external_ref: JSON.stringify({ provider: 'codex', sessionId: 'native-second' }),
      },
    ],
  }
  const files = {
    'sessions/rollout-native-first.jsonl': {},
    'sessions/rollout-native-second.jsonl': {},
  }
  assert.doesNotThrow(() => nativeTranscriptsPresent(snapshot, files))
  assert.throws(() =>
    nativeTranscriptsPresent(snapshot, {
      'sessions/rollout-native-first.jsonl': {},
      '.tmp/plugin/fixture.jsonl': {},
    }),
  )
  assert.throws(() =>
    nativeTranscriptsPresent(snapshot, { ...files, 'other/rollout-native-first.jsonl': {} }),
  )
})

test('reads the registry a normal packaged launch writes on a fresh Mac', () => {
  const appData = mkdtempSync(join(tmpdir(), 'fictional-mac-registry-'))
  try {
    const dataRoot = join(appData, '@brobot2')
    const userData = join(dataRoot, 'desktop')
    const appRegistry = workspaceListFile({ appData, userData, hidden: false, packaged: true })
    rememberWorkspace(appRegistry, userData, 10)
    const upgradeRegistry = packagedRegistryFile(dataRoot)
    assert.equal(upgradeRegistry, appRegistry)
    assert.equal(existsSync(upgradeRegistry), true)
    assert.equal(existsSync(join(dataRoot, 'workspaces.json')), false)
  } finally {
    rmSync(appData, { recursive: true, force: true })
  }
})

function checkpoint() {
  const id = '12345678-1234-4234-8234-123456789abc',
    workspaceId = '87654321-4321-4321-8321-cba987654321'
  const files = {
    'database.sqlite': Buffer.from('a checked synthetic database'),
    'drafts.json': Buffer.from('{"drafts":[{"text":"unsent café"}]}'),
    'workspace.json': Buffer.from('{"name":"Fictional lab"}'),
  }
  const state = { 'drafts.json': files['drafts.json'], 'workspace.json': files['workspace.json'] }
  const migrations = [{ createdAt: 42, hash: 'lineage' }]
  const entry = (bytes) => ({ bytes: bytes.length, sha256: hash(bytes) })
  return {
    files,
    expected: { id, workspaceId, source: 'abc123', migrations, state },
    manifest: {
      format: 'brobot-checkpoint',
      version: 1,
      id,
      workspaceId,
      createdAt: '2026-10-07T10:00:00.000Z',
      reason: 'first-start-of-release',
      madeBy: { appVersion: '0.0.99', build: 'abc123' },
      database: { file: 'database.sqlite', ...entry(files['database.sqlite']), migrations },
      files: STATE_FILES.map((name) =>
        files[name] ? { name, present: true, ...entry(files[name]) } : { name, present: false },
      ),
    },
  }
}
test('verifies a present active theme and rejects missing or changed theme bytes', () => {
  const { manifest, files, expected } = checkpoint()
  const bytes = Buffer.from('{"theme":"classic"}')
  files['active-theme.json'] = bytes
  expected.state['active-theme.json'] = bytes
  const theme = manifest.files.find((file) => file.name === 'active-theme.json')
  Object.assign(theme, { present: true, bytes: bytes.length, sha256: hash(bytes) })
  assert.doesNotThrow(() => verifyCheckpoint(manifest, files, expected))
  assert.throws(() =>
    verifyCheckpoint(manifest, { ...files, 'active-theme.json': undefined }, expected),
  )
  assert.throws(() =>
    verifyCheckpoint(manifest, { ...files, 'active-theme.json': Buffer.from('changed') }, expected),
  )
  assert.throws(() =>
    verifyCheckpoint(manifest, files, {
      ...expected,
      state: { ...expected.state, 'active-theme.json': undefined },
    }),
  )
})

test('verifies every manifest byte count, hash, lineage and fixture state', () => {
  const { manifest, files, expected } = checkpoint()
  assert.equal(verifyCheckpoint(manifest, files, expected).id, expected.id)
  for (const mutate of [
    (m) => {
      m.version = 2
    },
    (m) => {
      m.id = '../elsewhere'
    },
    (m) => {
      m.madeBy.appVersion = '0.0.98'
    },
    (m) => {
      m.database.bytes++
    },
    (m) => {
      m.database.migrations = []
    },
    (m) => {
      m.files.pop()
    },
    (m) => {
      m.files.find((file) => file.name === 'drafts.json').sha256 = 'wrong'
    },
    (m) => {
      m.files[0].name = '../secret'
    },
    (m) => {
      m.files[1] = m.files[0]
    },
  ]) {
    const damaged = structuredClone(manifest)
    mutate(damaged)
    assert.throws(() => verifyCheckpoint(damaged, files, expected))
  }
  assert.throws(() =>
    verifyCheckpoint(manifest, { ...files, 'database.sqlite': Buffer.from('damaged') }, expected),
  )
  assert.throws(() => verifyCheckpoint(manifest, files, { ...expected, workspaceId: 'other' }))
})

test('the package an app archive carries is read as @electron/asar writes it', async () => {
  const desktop = createRequire(resolve('apps/desktop/package.json'))
  const builder = createRequire(desktop.resolve('electron-builder'))
  const asar = createRequire(builder.resolve('app-builder-lib'))('@electron/asar')
  const root = mkdtempSync(join(tmpdir(), 'brobot-asar-'))
  try {
    const app = join(root, 'app')
    mkdirSync(join(app, 'out'), { recursive: true })
    writeFileSync(join(app, 'out', 'main.js'), 'console.log("café")\n'.repeat(500))
    const manifest = { name: '@brobot2/desktop', version: '0.0.99', description: 'b-café' }
    writeFileSync(join(app, 'package.json'), JSON.stringify(manifest))
    // @electron/asar 3.4 resolves with its write stream once it has ended it, before the last
    // bytes are written; the archive is read once they are.
    await finished(await asar.createPackage(app, join(root, 'app.asar')))
    assert.deepEqual(packageOfAsar(join(root, 'app.asar')), manifest)
    writeFileSync(join(root, 'cut.asar'), Buffer.alloc(6))
    assert.throws(() => packageOfAsar(join(root, 'cut.asar')))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('accepts the retention file set to forever but refuses one left deleting or gone', () => {
  const name = 'transcript-retention.json'
  const bytes = (value) => Buffer.from(JSON.stringify(value))
  const before = { period: 90, checkedAt: 10, cleared: [] }
  const after = { ...before, period: 'forever', scanAfter: '' }
  const was = { [name]: bytes(before) }
  assert.doesNotThrow(() => statePreserved(was, { [name]: bytes(after) }))
  assert.doesNotThrow(() => statePreserved({}, { [name]: bytes({ period: 'forever' }) }))
  assert.throws(
    () => statePreserved({}, { [name]: bytes({ period: 90 }) }),
    /State presence changed/,
  )
  for (const damaged of [{ ...after, period: 365 }, { period: 'forever' }]) {
    assert.throws(() => statePreserved(was, { [name]: bytes(damaged) }), /State bytes changed/)
  }
  assert.throws(() => statePreserved(was, {}), /State presence changed/)
  assert.throws(() => statePreserved(was, { [name]: Buffer.from('{') }), /State bytes changed/)
  for (const other of ['workspace.json', 'drafts.json']) {
    assert.throws(
      () =>
        statePreserved(
          { ...was, [other]: Buffer.from('{"name":"Fictional"}') },
          { [name]: bytes(after), [other]: Buffer.from('{ "name": "Fictional" }') },
        ),
      /State bytes changed/,
    )
  }
})

test('the first fixture turn uses the provider and model configured for the local server', async () => {
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
  const calls = []
  const runtime = {
    createSession: async (input) => {
      calls.push(['create', input])
      return {
        sessionId: 'fictional-session',
        provider: input.provider,
        settings: { model: input.model },
      }
    },
    send: async (input) => calls.push(['send', input]),
  }
  const cdp = { evaluate: (body) => new AsyncFunction('window', body)({ api: { runtime } }) }
  const connectionId = 'codex:sign-in'
  assert.equal(await startLocalModelTurn(cdp, 'A fictional first turn'), 'fictional-session')
  assert.deepEqual(calls, [
    ['create', { provider: 'codex', connectionId, model: SCRIPTED_MODEL, approvalMode: 'auto' }],
    ['send', { sessionId: 'fictional-session', text: 'A fictional first turn' }],
  ])
  assert.equal(/^model = "([^"]+)"/m.exec(codexConfigFor(47124))?.[1], calls[0][1].model)
  assert.match(codexConfigFor(47124), /base_url = "http:\/\/127\.0\.0\.1:47124\/v1"/)
})

test('a wrong provider, model or missing conversation id cannot receive the fixture message', async () => {
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
  for (const created of [
    { sessionId: 'fictional-session', provider: 'claude', settings: { model: SCRIPTED_MODEL } },
    {
      sessionId: 'fictional-session',
      provider: 'codex',
      settings: { model: 'fictional-other-model' },
    },
    { provider: 'codex', settings: { model: SCRIPTED_MODEL } },
  ]) {
    let sent = false
    const runtime = {
      createSession: async () => created,
      send: async () => {
        sent = true
      },
    }
    const cdp = { evaluate: (body) => new AsyncFunction('window', body)({ api: { runtime } }) }
    await assert.rejects(startLocalModelTurn(cdp, 'A fictional first turn'))
    assert.equal(sent, false)
  }
})

test('fixture progress locates create, send and their refusals without claiming a response', async () => {
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
  for (const failAt of [null, 'create', 'send']) {
    const steps = []
    const runtime = {
      createSession: async (input) => {
        if (failAt === 'create') throw new Error('fixture-create-refused')
        return {
          sessionId: 'fictional-session',
          provider: input.provider,
          settings: { model: input.model },
        }
      },
      send: async () => {
        if (failAt === 'send') throw new Error('fixture-send-refused')
      },
    }
    const cdp = { evaluate: (body) => new AsyncFunction('window', body)({ api: { runtime } }) }
    const run = startLocalModelTurn(cdp, 'Fictional turn', {
      record: (phase, facts) => steps.push({ phase, ...facts }),
    })
    if (failAt) await assert.rejects(run)
    else assert.equal(await run, 'fictional-session')
    const expected = ['conversation-create-requested']
    if (failAt !== 'create') expected.push('conversation-created', 'turn-send-requested')
    if (!failAt) expected.push('turn-sent')
    assert.deepEqual(
      steps.map((one) => one.phase),
      expected,
    )
    assert.equal(
      steps.some((one) => one.phase === 'response-recorded'),
      false,
    )
  }
})

test('turn timeout facts keep session and failure states while discarding message bodies', async () => {
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
  const history = {
    entries: [
      { event: { type: 'session', state: 'started', ref: { private: 'discard-session-detail' } } },
      { event: { type: 'status', state: 'working' } },
      { event: { type: 'error', message: 'discard-error-detail' } },
      { event: { type: 'turn', state: 'failed' } },
      { event: { type: 'status', state: 'idle' } },
    ],
  }
  const runtime = { latestHistory: async () => history }
  const cdp = { evaluate: (body) => new AsyncFunction('window', body)({ api: { runtime } }) }
  const facts = await localModelTurnFacts(cdp, 'fictional-session', 'Fixture prompt')
  assert.equal(facts.responseRecorded, false)
  assert.equal(facts.providerSessionStarted, true)
  assert.equal(facts.hasError, true)
  assert.deepEqual(facts.turnCounts, { completed: 0, failed: 1, interrupted: 0 })
  assert.deepEqual(facts.statusCounts, {
    working: 1,
    idle: 1,
    waiting_permission: 0,
    ended: 0,
    errored: 0,
  })
  assert.equal(facts.eventCounts.status, 2)
  assert.equal(JSON.stringify(facts).includes('discard-'), false)
  history.entries.push(
    { event: { type: 'assistant_message', text: 'update rehearsal resp_update_rehearsal_4' } },
    { event: { type: 'turn', state: 'completed' } },
    { event: { type: 'user_turn', text: 'Fixture prompt' } },
  )
  assert.equal(
    (await localModelTurnFacts(cdp, 'fictional-session', 'Fixture prompt')).responseRecorded,
    false,
  )
  history.entries.push({
    event: { type: 'assistant_message', text: 'update rehearsal resp_update_rehearsal_5' },
  })
  assert.equal(
    (await localModelTurnFacts(cdp, 'fictional-session', 'Fixture prompt')).responseRecorded,
    false,
  )
  history.entries.push({ event: { type: 'turn', state: 'completed' } })
  assert.equal(
    (await localModelTurnFacts(cdp, 'fictional-session', 'Fixture prompt')).responseId,
    'resp_update_rehearsal_5',
  )
  assert.equal(
    (await localModelTurnFacts(cdp, 'fictional-session', 'Fixture prompt')).responseRecorded,
    true,
  )
  assert.equal(
    (await localModelTurnFacts(cdp, 'fictional-session', 'Other prompt')).responseRecorded,
    false,
  )
})

test('answered and thrown app refusals stay structured, and no message is sent', async () => {
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
  for (const rejected of [false, true]) {
    let sent = false
    const runtime = {
      createSession: async (input) => {
        assert.equal(input.answerARefusal, true)
        if (rejected) throw new Error('fictional refusal')
        return { refused: { reason: 'sign-in', said: 'fictional refusal' } }
      },
      send: async () => {
        sent = true
      },
    }
    const cdp = { evaluate: (body) => new AsyncFunction('window', body)({ api: { runtime } }) }
    await assert.rejects(
      startLocalModelTurn(cdp, 'fictional turn', { answerARefusal: true }),
      (error) => error.refusal.said === 'fictional refusal',
    )
    assert.equal(sent, false)
  }
})

test('a refused resume sends nothing and keeps the app’s words', async () => {
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
  let sent = false
  const runtime = {
    createSession: async () => {
      throw new Error('must resume the existing conversation')
    },
    resume: async () => {
      throw new Error('fictional resume refusal')
    },
    send: async () => {
      sent = true
    },
  }
  const cdp = { evaluate: (body) => new AsyncFunction('window', body)({ api: { runtime } }) }
  await assert.rejects(
    startLocalModelTurn(cdp, 'fictional resumed turn', { sessionId: 'fictional-existing-session' }),
    (error) => error.refusal.said === 'fictional resume refusal',
  )
  assert.equal(sent, false)
})

test('requires the exact checkpoint reason and a valid date for either migration path', () => {
  const { manifest, files, expected } = checkpoint()
  for (const reason of ['before-migration', 'first-start-of-release']) {
    const copy = { ...manifest, reason }
    assert.doesNotThrow(() => verifyCheckpoint(copy, files, { ...expected, reason }))
    const other = reason === 'before-migration' ? 'first-start-of-release' : 'before-migration'
    assert.throws(() => verifyCheckpoint(copy, files, { ...expected, reason: other }))
    assert.throws(() =>
      verifyCheckpoint({ ...copy, createdAt: 'bad date' }, files, { ...expected, reason }),
    )
  }
})

test('live candidate migrations retain the baseline prefix and complete the candidate lineage', () => {
  const before = baseline(),
    after = structuredClone(before)
  const candidateLineage = [
    { createdAt: 42, hash: 'lineage', lf: 'lineage', crlf: 'lineage' },
    { createdAt: 43, hash: 'next', lf: 'next', crlf: 'next' },
  ]
  after.migrations.push({ id: 2, hash: 'next', created_at: 43 })
  assert.doesNotThrow(() => dataPreserved(before, after, { candidateLineage }))
  for (const changed of [
    (a) => a.migrations.pop(),
    (a) => (a.migrations[0].hash = 'different'),
    (a) => (a.migrations[1].hash = 'different'),
    (a) => a.migrations.push({ id: 3, hash: 'extra', created_at: 44 }),
    (a) => (a.events[0].payload = 'changed'),
  ]) {
    const damaged = structuredClone(after)
    changed(damaged)
    assert.throws(() => dataPreserved(before, damaged, { candidateLineage }))
  }
  assert.throws(() => dataPreserved(before, after))
})
