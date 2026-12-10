import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { launchSetupProbe, providerRoster } from '../lib/app-source.mjs'
import {
  A_STANDING_STOPS_SETUP,
  appExeIn,
  betaAsset,
  bundleIn,
  CHECKPOINT_LINE,
  copiesSince,
  credentialSeen,
  FAIL_LINE,
  installerGuid,
  isPublishedRelease,
  jobSummary,
  lastResortStop,
  launchSetupExpected,
  packagingNames,
  providerReady,
  READY_LINE,
  RECOVERY_ONLY_LINE,
  NOTHING_RAN_LIMIT,
  resultLine,
  rowsPreserved,
  startOrder,
  stateKept,
  theCandidateInstaller,
  turnOutcome,
  whatRunsIsSaid,
  APP_NAMES_BEFORE,
  keychainAttributes,
  keychainEntryFor,
} from '../lib/upgrade-path.mjs'
import { copy, ROOT, RUNNER_FILES, runnerSource } from './upgrade-runner-source.mjs'

describe('how the runner ends the app on Windows', () => {
  it('asks it to close by its own window: taskkill is only ever the forced end', () => {
    const calls = [...runnerSource().matchAll(/spawnSync\('taskkill', \[([^\]]*)\]/g)]
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.map(([, argv]) => argv).filter((argv) => !argv.includes("'/F'"))).toEqual([])
    expect(runnerSource()).toContain('asked = askTheAppToClose(pid)')
  })

  it('and the Windows update test asks the same way, through the same code', () => {
    const update = readFileSync(join(ROOT, 'scripts/windows-update-test.mjs'), 'utf8')
    const calls = [...update.matchAll(/spawnSync\('taskkill', \[([^\]]*)\]/g)]
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.map(([, argv]) => argv).filter((argv) => !argv.includes("'/F'"))).toEqual([])
    expect(update).toContain("import { askTheAppToClose } from './lib/windows-close.mjs'")
    expect(runnerSource()).toContain("import { askTheAppToClose } from '../windows-close.mjs'")
  })
})

describe('the published release used as the old build', () => {
  const release = {
    tag_name: 'v7.2.3',
    draft: false,
    prerelease: false,
    published_at: '2026-01-02T03:04:05Z',
  }

  it('accepts a published full release', () => {
    expect(isPublishedRelease(release, 'v7.2.3')).toBe(true)
  })

  it('also accepts a published prerelease', () => {
    expect(
      isPublishedRelease(
        { ...release, tag_name: 'v7.2.3-beta.1', prerelease: true },
        'v7.2.3-beta.1',
      ),
    ).toBe(true)
  })

  it('refuses drafts, an unspecified draft status and a different tag for either release kind', () => {
    for (const prerelease of [false, true]) {
      const oldBuild = { ...release, prerelease }
      expect(isPublishedRelease({ ...oldBuild, draft: true }, 'v7.2.3')).toBe(false)
      expect(isPublishedRelease({ ...oldBuild, draft: undefined }, 'v7.2.3')).toBe(false)
      expect(isPublishedRelease(oldBuild, 'v7.2.4')).toBe(false)
    }
  })
})

describe('the beta installer a release offers', () => {
  const digest = `sha256:${'a'.repeat(64)}`
  const assets = [
    { name: 'BroBot-Setup-0.0.0-x64-windows-beta-12.exe', size: 300, digest },
    { name: 'BroBot-0.0.0-arm64-mac-beta-1.dmg', size: 200, digest },
  ]

  it('is the one file for the OS, with the SHA-256 the release publishes', () => {
    expect(betaAsset(assets, 'windows')).toEqual({
      name: 'BroBot-Setup-0.0.0-x64-windows-beta-12.exe',
      size: 300,
      sha256: 'a'.repeat(64),
    })
    expect(betaAsset(assets, 'mac').name).toBe('BroBot-0.0.0-arm64-mac-beta-1.dmg')
  })

  it('is refused when there is none, two, or one with no size', () => {
    expect(() => betaAsset([], 'windows')).toThrow('exactly one windows installer')
    expect(() =>
      betaAsset([...assets, { name: 'BroBot-Setup-0.0.1-x64.exe', size: 1, digest }], 'windows'),
    ).toThrow('holds 2')
    expect(() => betaAsset([{ name: 'BroBot-0.0.0-arm64.dmg', size: 0, digest }], 'mac')).toThrow(
      'no size',
    )
  })

  it('is found under whatever name the beta was built, and never as its blockmap or archive', () => {
    const renamed = [
      { name: 'BroCrew-Setup-0.1.0-x64.exe', size: 300, digest },
      { name: 'BroCrew-Setup-0.1.0-x64.exe.blockmap', size: 3, digest },
      { name: 'BroCrew-0.1.0-arm64.dmg', size: 200, digest },
      { name: 'BroCrew-0.1.0-arm64.dmg.blockmap', size: 2, digest },
      { name: 'BroCrew-0.1.0-arm64-mac.zip', size: 2, digest },
    ]
    expect(betaAsset(renamed, 'windows').name).toBe('BroCrew-Setup-0.1.0-x64.exe')
    expect(betaAsset(renamed, 'mac').name).toBe('BroCrew-0.1.0-arm64.dmg')
  })

  it('is refused with no published SHA-256, or one that is not a SHA-256', () => {
    const [windows] = assets
    for (const published of [undefined, null, '', 'sha256:abc', `sha512:${'a'.repeat(64)}`]) {
      expect(() => betaAsset([{ ...windows, digest: published }], 'windows')).toThrow(
        'publishes no SHA-256',
      )
    }
  })
})

describe('the names each build goes by', () => {
  const yaml = [
    '# a comment that says productName: Other',
    'appId: com.brobot2.desktop',
    'productName: BroCrew',
    'directories:',
    '  output: dist',
    'nsis:',
    '  artifactName: ${productName}-Setup-${version}-x64.${ext}',
  ].join('\n')

  it('reads the app id and the product name from the build’s packaging', () => {
    expect(packagingNames(yaml)).toEqual({ appId: 'com.brobot2.desktop', productName: 'BroCrew' })
    const real = readFileSync(join(ROOT, 'apps', 'desktop', 'electron-builder.yml'), 'utf8')
    expect(packagingNames(real).appId).toBe('com.brobot2.desktop')
  })

  it('refuses packaging with no name, or one the lane can’t put in a path or a pattern', () => {
    expect(() => packagingNames('appId: com.brobot2.desktop')).toThrow('no product name')
    expect(() => packagingNames(`${yaml}\n`.replace('BroCrew', "Bro'Crew"))).toThrow(
      'no product name',
    )
    expect(() => packagingNames('productName: BroCrew')).toThrow('no app id')
  })

  it('finds a Windows install by the key electron-builder makes from the app id, whatever its name', () => {
    expect(installerGuid('com.brobot2.desktop')).toBe('19c3cbeb-8425-54f9-a9f1-9d170d16fc83')
    expect(installerGuid('com.example.other')).not.toBe('19c3cbeb-8425-54f9-a9f1-9d170d16fc83')
  })

  it('takes the candidate’s one installer of its version from the build’s output, under any name', () => {
    const dist = [
      'BroCrew-Setup-0.1.0-x64.exe',
      'BroCrew-Setup-0.1.0-x64.exe.blockmap',
      'BroCrew-0.1.0-arm64.dmg',
      'BroCrew-0.1.0-arm64.dmg.blockmap',
      'builder-debug.yml',
      'win-unpacked',
      'mac-arm64',
    ]
    expect(theCandidateInstaller(dist, 'windows', '0.1.0')).toBe('BroCrew-Setup-0.1.0-x64.exe')
    expect(theCandidateInstaller(dist, 'mac', '0.1.0')).toBe('BroCrew-0.1.0-arm64.dmg')
    expect(() => theCandidateInstaller(dist, 'windows', '0.1.1')).toThrow('holds 0')
    expect(() =>
      theCandidateInstaller(['BroCrew-Setup-0x1y0-x64.exe'], 'windows', '0.1.0'),
    ).toThrow('holds 0')
    expect(() =>
      theCandidateInstaller([...dist, 'BroBot-Setup-0.1.0-x64.exe'], 'windows', '0.1.0'),
    ).toThrow('holds 2')
  })

  it('reads the product name a Windows install was made under from its one program', () => {
    expect(
      appExeIn([
        'BroCrew.exe',
        'Uninstall BroCrew.exe',
        'ffmpeg.dll',
        'resources',
        'LICENSES.chromium.html',
      ]),
    ).toEqual({ exe: 'BroCrew.exe', productName: 'BroCrew' })
    expect(() => appExeIn(['Uninstall BroBot.exe'])).toThrow('holds 0')
    expect(() => appExeIn(['BroBot.exe', 'BroCrew.exe', 'Uninstall BroCrew.exe'])).toThrow(
      'holds 2',
    )
  })

  it('reads the product name a Mac build was made under from the one app in its disk image', () => {
    expect(bundleIn(['.background', '.DS_Store', 'Applications', 'BroCrew.app'])).toEqual({
      bundle: 'BroCrew.app',
      productName: 'BroCrew',
    })
    expect(() => bundleIn(['Applications'])).toThrow('holds 0')
    expect(() => bundleIn(['BroBot.app', 'BroCrew.app'])).toThrow('holds 2')
  })
})

const firstStart = (log, extra = {}) => startOrder(log, { checkpoint: true, ...extra })
const backgroundStart = (log, observation) =>
  firstStart(log, { completion: 'background', observation })

describe('a start’s whole log', () => {
  const first = ['booting', CHECKPOINT_LINE, 'migrations', READY_LINE].join('\n')

  it('keeps synchronous/repeated-start controls and requires real DOM evidence for background completion', () => {
    expect(firstStart(first)).toEqual({ ready: 3, checkedCopy: 1 })
    expect(startOrder(`x\r\n${READY_LINE}\r\n`, { checkpoint: false }).checkedCopy).toBeNull()
    const observation = {
      launched: 10,
      responsive: 20,
      absent: 21,
      completed: 50,
      manifestAbsent: true,
    }
    const log = `${READY_LINE}\n${CHECKPOINT_LINE}`
    expect(() => backgroundStart(log, observation)).not.toThrow()
    for (const changed of [
      null,
      { ...observation, manifestAbsent: false },
      { ...observation, responsive: 51 },
      { ...observation, completed: 20 },
      { ...observation, completed: NaN },
    ]) {
      expect(() => backgroundStart(log, changed)).toThrow('Responsive ordinary DOM')
    }
    expect(() => backgroundStart(`${log}\n${CHECKPOINT_LINE}`, observation)).toThrow('found 2')
    expect(
      firstStart(log, {
        completion: 'functional-background',
        observation: { ...observation, manifestAbsent: false },
      }).backgroundObservation,
    ).toBe('already-complete-no-overlap-credit')
    expect(
      firstStart(log, { completion: 'functional-background', observation }).backgroundObservation,
    ).toBe('witnessed-overlap')
    expect(() =>
      firstStart(log, {
        completion: 'functional-background',
        observation: { ...observation, completed: undefined },
      }),
    ).toThrow('Responsive ordinary DOM')
  })

  it('fails a failed start, a recovery-only start, two READYs, and a copy in the wrong place', () => {
    expect(() => firstStart(`${FAIL_LINE}\nThe data is newer.`)).toThrow('The data is newer.')
    expect(() => startOrder(`${RECOVERY_ONLY_LINE}\n${READY_LINE}`, { checkpoint: false })).toThrow(
      'recovery window',
    )
    expect(() => firstStart(`${READY_LINE}\n${CHECKPOINT_LINE}`)).toThrow('before READY')
    expect(() => startOrder(first, { checkpoint: false })).toThrow('another recovery copy')
    expect(() => firstStart('nothing')).toThrow('found 0')
  })

  it('fails what is said after READY: a second READY, a late copy, a late failure', () => {
    expect(() => firstStart(`${first}\nlater\n${READY_LINE}`)).toThrow('found 2')
    expect(() => firstStart(`${first}\n${CHECKPOINT_LINE}`)).toThrow('found 2')
    expect(() => firstStart(`${first}\n${FAIL_LINE}\nIt stopped.`)).toThrow('It stopped.')
  })
})

describe('connection columns added by a candidate upgrade', () => {
  const defaults = {
    agent_identity: { connection_id: null },
    provider_session: { connection_id: null },
  }
  const before = {
    agent_identity: [{ id: 'aid:fern', slug: 'fern', model_choice: 'fictional model' }],
    provider_session: [
      { id: 'fictional-thread', external_ref: 'original-thread', cwd: '/fictional/original' },
    ],
    provider_api_key: [{ provider: 'codex', sealed: 'fictional-sealed-reference' }],
    events: [{ id: 'fictional-event', payload: 'Fictional history' }],
  }
  const keys = {
    agent_identity: ['id'],
    provider_session: ['id'],
    provider_api_key: ['provider'],
    events: ['id'],
  }
  const migrated = () => ({
    ...copy(before),
    agent_identity: before.agent_identity.map((row) => ({ ...row, connection_id: null })),
    provider_session: before.provider_session.map((row) => ({ ...row, connection_id: null })),
  })
  const compare = (after, original = before, mayMove) =>
    rowsPreserved(original, after, mayMove, keys, undefined, defaults)

  it('accepts only the declared null additions while retaining every original field', () => {
    expect(compare(migrated())).toEqual({ lost: [], added: {} })
  })

  it.each(['agent_identity', 'provider_session'])(
    'requires the new column to exist on migrated %s rows',
    (table) => {
      const after = migrated()
      delete after[table][0].connection_id
      expect(compare(after).lost).toEqual([
        { table, row: JSON.stringify([before[table][0].id]), changed: ['connection_id'] },
      ])
    },
  )

  for (const table of ['agent_identity', 'provider_session']) {
    it.each([undefined, '', 'fictional-connection', 0, false])(
      `rejects an undeclared new ${table} binding %s`,
      (value) => {
        const after = migrated()
        after[table][0].connection_id = value
        expect(compare(after).lost).toEqual([
          { table, row: JSON.stringify([before[table][0].id]), changed: ['connection_id'] },
        ])
      },
    )
  }

  it('keeps a previously recorded binding exact instead of resetting it to the migration default', () => {
    const original = migrated()
    original.provider_session[0].connection_id = 'codex:api-key'
    expect(compare(copy(original), original).lost).toEqual([])
    const changed = copy(original)
    changed.provider_session[0].connection_id = null
    expect(compare(changed, original).lost).toEqual([
      { table: 'provider_session', row: '["fictional-thread"]', changed: ['connection_id'] },
    ])
  })

  it('does not ignore new bindings even when a caller names them as movable', () => {
    const after = migrated()
    after.provider_session[0].connection_id = 'fictional-connection'
    expect(compare(after, before, { provider_session: ['connection_id'] }).lost).toHaveLength(1)
  })

  it.each([
    ['agent_identity', 'model_choice'],
    ['provider_session', 'external_ref'],
    ['provider_session', 'cwd'],
    ['provider_api_key', 'sealed'],
    ['events', 'payload'],
  ])('still refuses a changed original %s.%s', (table, column) => {
    const after = migrated()
    after[table][0][column] = 'fictional rewritten value'
    expect(compare(after).lost).toEqual([
      {
        table,
        row: JSON.stringify(keys[table].map((key) => before[table][0][key])),
        changed: [column],
      },
    ])
  })

  it('does not permit unrelated new fields or change the recovery-copy comparison', () => {
    const after = migrated()
    after.agent_identity[0].unexpected = null
    expect(compare(after).lost).toEqual([
      { table: 'agent_identity', row: '["aid:fern"]', changed: ['unexpected'] },
    ])
    expect(rowsPreserved(before, migrated(), {}, keys).lost).toHaveLength(2)
    expect(rowsPreserved(before, copy(before), {}, keys).lost).toEqual([])
  })
})

describe('the transcript retention file is set to keep every transcript', () => {
  const name = 'transcript-retention.json'
  const earlier = {
    period: 90,
    checkedAt: 10,
    scanAfter: 'default/orchard/codex/sessions/2026/01/kept.jsonl',
    cleared: [{ at: 10, days: 90, conversations: 2, bytes: 40 }],
  }
  const check = (after, before = earlier) =>
    stateKept(
      { [name]: Buffer.from(JSON.stringify(before)) },
      { [name]: Buffer.from(JSON.stringify(after)) },
      [name],
    )
  it.each([30, 90, 365])('accepts %s becoming forever with the rest of the file kept', (period) => {
    expect(check({ ...earlier, period: 'forever', scanAfter: '' }, { ...earlier, period })).toEqual(
      { lost: [], rewritten: [name], appeared: [] },
    )
  })
  it('accepts a file that appears saying forever', () => {
    expect(
      stateKept({}, { [name]: Buffer.from(JSON.stringify({ period: 'forever' })) }, [name]),
    ).toEqual({ lost: [], rewritten: [], appeared: [name] })
  })
  it.each([30, 90, 365, '90', null])('refuses a file left at %s', (period) => {
    expect(check({ ...earlier, period, scanAfter: '' }).lost).toEqual([
      `${name}: it no longer keeps every transcript`,
    ])
  })
  it('refuses losing what the earlier version recorded', () => {
    expect(check({ period: 'forever' }).lost).toEqual([
      `${name}: it no longer says what the beta wrote`,
    ])
  })
  it('refuses a file larger than the app can read', () => {
    const after = Buffer.from(JSON.stringify({ ...earlier, period: 'forever' }) + ' '.repeat(65536))
    expect(
      stateKept({ [name]: Buffer.from(JSON.stringify(earlier)) }, { [name]: after }, [name]).lost,
    ).toEqual([`${name}: it no longer keeps every transcript`])
  })
  it('still refuses a missing or unreadable retention file', () => {
    const before = { [name]: Buffer.from(JSON.stringify(earlier)) }
    expect(stateKept(before, {}, [name]).lost).toEqual([`${name}: it is gone`])
    expect(stateKept(before, { [name]: Buffer.from('unreadable') }, [name]).lost).toHaveLength(1)
  })
})

describe('what the candidate says of the agents it runs', () => {
  const AT = 1_791_400_000_000
  const figure = { running: 1, rssBytes: 210_000_000, cpuPercent: 1.5, at: AT }
  const none = (reason) => ({ running: 1, rssBytes: null, cpuPercent: null, at: AT, reason })
  const read = (codex, memory) => ({
    resources: { claude: { running: 0, rssBytes: 0, cpuPercent: 0, at: AT }, codex },
    memory,
  })
  const drawn = { conversations: [{ conversation: 'sess_1', bytes: 190_000_000 }] }
  const NOT_LISTED = 'This computer did not list its processes just now.'

  it('🔴 a figure in both answers passes', () => {
    expect(whatRunsIsSaid(read(figure, drawn))).toEqual({ outcome: 'measured', ok: true })
  })

  it.each([
    ['a plain one', 'BroCrew can’t measure its agents’ memory and CPU on Windows yet.'],
    ['a promise to ask again', `${NOT_LISTED.slice(0, -1)}; it is asked again in a moment.`],
    ['none', undefined],
  ])('⛔ no figure fails on either system, whatever its reason: %s', (_, reason) => {
    const said = read(none(reason), { conversations: [], unmeasured: reason })
    expect(whatRunsIsSaid(said)).toEqual({ outcome: 'no-figure', ok: false })
  })

  it.each([
    ['list no conversation', { conversations: [] }],
    ['say they could not measure', { ...drawn, unmeasured: NOT_LISTED }],
    ['carry an empty figure', { conversations: [{ conversation: 'sess_1', bytes: 0 }] }],
    ['were not read', null],
  ])('⛔ a figure on Providers and cards that %s fail', (_, memory) => {
    expect(whatRunsIsSaid(read(figure, memory))).toEqual({
      outcome: 'measured-on-one-and-not-the-other',
      ok: false,
    })
  })

  it('⚑ a run with nothing running says what it did not show', () => {
    expect(resultLine({ failures: [], knownLimits: [NOTHING_RAN_LIMIT] })).toBe(
      `passed with a known limit: ${NOTHING_RAN_LIMIT}`,
    )
    expect(NOTHING_RAN_LIMIT).toContain('does not show')
  })

  it('⚑ nothing running is said and passes; answers that were not read fail', () => {
    const idle = read({ running: 0, rssBytes: 0, cpuPercent: 0, at: AT }, { conversations: [] })
    expect(whatRunsIsSaid(idle)).toEqual({ outcome: 'nothing-was-running', ok: true })
    for (const unread of [null, {}, { resources: {} }, read({ running: '1' }, drawn)]) {
      expect(whatRunsIsSaid(unread)).toEqual({ outcome: 'not-read', ok: false })
    }
  })
})

describe('a turn on the saved key after the upgrade', () => {
  const post = (auth) => ({ method: 'POST', auth })
  const answered = {
    answer: 'resp_1',
    refused: null,
    refusedAt: null,
    refusedAfterMs: null,
    requests: [post('expected')],
  }
  const cantBeRead = {
    answer: null,
    refused:
      "Error invoking remote method 'runtime:command': Error: Saved key can’t be read, save it again in Settings.",
    refusedAt: 'start',
    refusedAfterMs: 2_100,
    requests: [],
  }
  const inUse = { set: true, inUse: true }
  const unreadable = { set: true, inUse: false, readState: 'unreadable' }

  it('passes when the model answered it on the fixture key', () => {
    expect(turnOutcome(answered, inUse)).toEqual({ outcome: 'answered', ok: true })
  })

  it('fails when any request reached the model with another key or none, answered or not', () => {
    for (const auth of ['other', 'missing']) {
      const turn = { ...answered, requests: [post('expected'), post(auth)] }
      expect(turnOutcome(turn, inUse)).toEqual({
        outcome: 'asked-the-model-without-the-key',
        ok: false,
      })
    }
    const wrongKey = {
      ...cantBeRead,
      refused: 'Invalid API key',
      refusedAt: 'send',
      refusedAfterMs: 1_000,
      requests: [post('other')],
    }
    expect(turnOutcome(wrongKey, unreadable)).toEqual({
      outcome: 'asked-the-model-without-the-key',
      ok: false,
    })
    expect(turnOutcome({ ...answered, requests: [] }, inUse)).toEqual({
      outcome: 'answered-without-asking-the-model',
      ok: false,
    })
    expect(turnOutcome({ ...answered, answer: null }, inUse)).toEqual({
      outcome: 'not-answered',
      ok: false,
    })
  })

  it('passes a start the app refused because it can’t read the key an earlier version sealed', () => {
    expect(turnOutcome(cantBeRead, unreadable)).toEqual({
      outcome: 'the-saved-key-cannot-be-read',
      ok: true,
    })
  })

  it('fails that refusal whenever one part of it is missing', () => {
    const not = (turn, status = unreadable) =>
      expect(turnOutcome(turn, status)).toEqual({ outcome: 'refused', ok: false })
    not({ ...cantBeRead, refusedAt: 'send' })
    not({ ...cantBeRead, refusedAfterMs: 61_000 })
    not({ ...cantBeRead, refused: 'Invalid API key' })
    not({ ...cantBeRead, refused: 'unknown session' })
    not(cantBeRead, inUse)
    not(cantBeRead, { set: true, inUse: false, readState: 'not-checked' })
    not(cantBeRead, null)
  })
})

describe('how the app closed, from its own log', () => {
  it('is by itself, or by its last-resort stop after the time it says', () => {
    expect(
      lastResortStop("BroCrew shut down in 8ms\nBroCrew reached Electron's quit at +138ms\n"),
    ).toBeNull()
    expect(
      lastResortStop(
        'BroCrew asked Electron to exit 2000ms ago and is still running; everything of ours is closed, so it is being stopped now',
      ),
    ).toBe(2000)
  })
})

describe('a run’s result', () => {
  const summary = {
    os: 'mac',
    betaTag: 'mac-beta-1',
    candidateVersion: '0.1.0',
    sourceSha: '8b3e150f306bd21a9038bd3ca19b44e0de00181c',
    outsideThisCheck: ['the in-app update buttons'],
    checks: [
      { name: 'a', ok: true },
      { name: 'b', ok: true },
    ],
    failures: [],
    knownLimits: [],
  }

  it('is passed, failed, or passed with the limit it passed with, never a bare pass then', () => {
    expect(resultLine(summary)).toBe('passed')
    expect(resultLine({ ...summary, knownLimits: [NOTHING_RAN_LIMIT] })).toBe(
      `passed with a known limit: ${NOTHING_RAN_LIMIT}`,
    )
    expect(resultLine({ failures: ['x', 'y'], knownLimits: [NOTHING_RAN_LIMIT] })).toBe(
      'failed: 2 check(s) did not hold',
    )
  })

  it.each([['delegate', 'hand-back'], []])(
    'lists the verified candidate skill membership: %s',
    (...names) => {
      const said = jobSummary({
        ...summary,
        result: resultLine(summary),
        candidateSkills: { names },
      })
      expect(said).toContain(`- Verified candidate built-in skills: ${names.join(', ') || 'none'}.`)
    },
  )

  it('is the first thing its job’s summary says, with the limit, the key and what it left out', () => {
    const limited = { ...summary, knownLimits: [NOTHING_RAN_LIMIT] }
    const said = jobSummary({
      ...limited,
      result: resultLine(limited),
      savedKeyAfterTheUpgrade: 'not in use: Saved key can’t be read',
      checkpoint: { id: 'c1', reason: 'first-start-of-release', madeBy: { appVersion: '0.1.0' } },
      baseline: { copies: [{ folder: 'b1', madeBy: { appVersion: '0.0.0', build: 'beta' } }] },
    })
    const lines = said.split('\n')
    expect(lines[0]).toBe('### Upgrade path · mac · mac-beta-1 → 0.1.0 (8b3e150f3)')
    expect(lines[2]).toBe(`**Passed with a known limit: ${NOTHING_RAN_LIMIT}.**`)
    expect(said).toContain('- Checks: 2 held, 0 did not.')
    expect(said).toContain('- The saved key after the upgrade: not in use')
    expect(said).toContain('- Recovery copies the beta left: 1, made by 0.0.0.')
    expect(said).toContain('- Recovery copy: c1 (first-start-of-release), made by 0.1.0.')
    expect(said.indexOf('the beta left: 1')).toBeLessThan(said.indexOf('Recovery copy: c1'))
    expect(said).toContain('- the in-app update buttons')
    expect(said).not.toContain('setup at launch')
  })

  it('says what the app’s setup at launch did, at each start', () => {
    const said = jobSummary({
      ...summary,
      result: resultLine(summary),
      firstStart: { launchSetup: { opensProviders: true } },
      secondStart: { launchSetup: { opensProviders: false } },
    })
    expect(said).toContain(
      "- The app's setup at launch: first start, Settings → Providers, as no provider is ready; second start, nothing opened.",
    )
  })

  it('names each check that did not hold, when it failed before any copy or turn', () => {
    const failed = {
      ...summary,
      failures: ['the start did not fail'],
      checks: [{ name: 'a', ok: false }],
    }
    const said = jobSummary({ ...failed, result: resultLine(failed) })
    expect(said).toContain('**Failed: 1 check(s) did not hold.**')
    expect(said).toContain('- Did not hold: the start did not fail')
    expect(said).not.toContain('Recovery copy')
    expect(said).not.toContain('Recovery copies')
  })

  it('says the beta left no recovery copy when it predates them', () => {
    const said = jobSummary({ ...summary, result: resultLine(summary), baseline: { copies: [] } })
    expect(said).toContain('- Recovery copies the beta left: none.')
  })
})

describe('the app’s setup at launch, as the check expects it', () => {
  const installed = (standing) => ({ version: '2.1.0', program: { from: 'found', standing } })
  const carried = { version: '0.133.0', program: { from: 'carried', standing: 'tested' } }
  const install = { tool: 'Claude Code', install: null, signInCommand: 'claude', platform: 'macOS' }
  const account = { state: 'usable', login: 'account' }
  const onAKey = { state: 'usable', login: 'api-key' }
  const claude = (over = {}) => ({
    provider: 'claude',
    version: installed('tested'),
    setup: install,
    auth: account,
    keyRefused: false,
    ...over,
  })
  const codex = (over = {}) => ({
    provider: 'codex',
    version: carried,
    setup: null,
    auth: onAKey,
    keyRefused: false,
    ...over,
  })

  it('asks about the app’s own providers in its order, and stops on the standings the app warns of', async () => {
    const { roster, source } = launchSetupProbe()
    expect(providerRoster()).toEqual(roster)
    const providers = roster.map(({ provider }) => provider)
    const runtime = {
      providerVersions: vi.fn(async () => ({ opencode: installed('tested') })),
      providerSetup: vi.fn(async () => ({ opencode: null })),
      apiKeyStatus: vi.fn(async () => ({ set: false })),
      checkProviderAuth: vi.fn(async ({ provider }) => {
        if (provider === 'opencode') throw new Error('Fictional auth read failed')
        return account
      }),
    }
    const read = await runInNewContext(`(async () => { ${source} })()`, {
      window: { api: { runtime } },
    })
    expect(runtime.providerVersions).toHaveBeenCalledExactlyOnceWith()
    expect(runtime.providerSetup).toHaveBeenCalledExactlyOnceWith()
    expect(runtime.apiKeyStatus.mock.calls).toEqual(providers.map((provider) => [{ provider }]))
    expect(runtime.checkProviderAuth.mock.calls).toEqual(
      providers.map((provider) => [{ provider, profileId: 'brobot' }]),
    )
    expect(read).toEqual({
      versions: { answer: { opencode: installed('tested') } },
      setup: { answer: { opencode: null } },
      keys: Object.fromEntries(providers.map((provider) => [provider, { answer: { set: false } }])),
      auth: {
        claude: { answer: account },
        codex: { answer: account },
        opencode: { error: 'Error: Fictional auth read failed' },
      },
    })
    const shared = readFileSync(join(ROOT, 'apps/desktop/src/shared/runtime-ipc.ts'), 'utf8')
    const warns = /export const A_STANDING_WARNS:[^=]*= \{([^}]*)\}/.exec(shared)
    expect(warns, 'A_STANDING_WARNS is no longer where this reads it').not.toBeNull()
    expect(
      Object.fromEntries(
        [...warns[1].matchAll(/'?([\w-]+)'?: (true|false)/g)].map(([, standing, stops]) => [
          standing,
          stops === 'true',
        ]),
      ),
    ).toEqual(A_STANDING_STOPS_SETUP)
  })

  it('counts a provider ready on a program that runs and a usable sign-in, with no refused key', () => {
    expect(providerReady(claude())).toBe(true)
    expect(providerReady(claude({ version: installed('newer-than-tested') }))).toBe(true)
    expect(providerReady(codex())).toBe(true)
    expect(providerReady(codex({ setup: undefined }))).toBe(true)
    expect(providerReady(claude({ setup: null, version: installed('missing') }))).toBe(true)
  })

  it('counts it not ready on a missing, unread, old or unreadable program, whatever its sign-in', () => {
    for (const version of [
      installed('missing'),
      installed('older-than-tested'),
      installed('unreadable'),
      { version: null, reason: 'could not look' },
    ]) {
      expect(providerReady(claude({ version })), JSON.stringify(version)).toBe(false)
      expect(providerReady(claude({ version, auth: null })), JSON.stringify(version)).toBe(false)
    }
  })

  it('counts it not ready on a sign-in that is absent, stale or unread, or a key that was refused or can’t be read', () => {
    for (const auth of [
      { state: 'absent' },
      { state: 'absent', why: 'unreadable' },
      { state: 'stale' },
      { state: 'unknown', reason: 'could not ask' },
    ]) {
      expect(providerReady(codex({ auth })), JSON.stringify(auth)).toBe(false)
    }
    expect(providerReady(codex({ keyRefused: true }))).toBe(false)
    expect(providerReady(claude({ keyRefused: true }))).toBe(true)
    expect(providerReady(codex({ keyUnreadable: true }))).toBe(false)
    expect(providerReady(claude({ keyUnreadable: true }))).toBe(false)
  })

  it('is undecided while a fact it needs has not been read', () => {
    expect(providerReady(codex({ auth: null }))).toBeNull()
    expect(providerReady(claude({ version: null }))).toBeNull()
    expect(providerReady(claude({ auth: null }))).toBeNull()
  })

  it('goes to Settings → Providers only when no provider is ready, and opens no dialog', () => {
    const missing = claude({ version: installed('missing'), auth: { state: 'absent' } })
    const signedOut = codex({ auth: { state: 'absent' } })
    expect(launchSetupExpected([missing, codex()])).toEqual({
      opensProviders: false,
      ready: [
        { provider: 'claude', ready: false },
        { provider: 'codex', ready: true },
      ],
      undecided: false,
    })
    expect(launchSetupExpected([missing, signedOut]).opensProviders).toBe(true)
    expect(launchSetupExpected([claude(), codex()]).opensProviders).toBe(false)
    expect(
      launchSetupExpected([claude({ keyUnreadable: true }), codex({ keyUnreadable: true })])
        .opensProviders,
    ).toBe(true)
    expect(
      launchSetupExpected([
        missing,
        codex({ auth: { state: 'unknown', reason: 'could not ask' } }),
      ]),
    ).toMatchObject({ opensProviders: false, undecided: false })
    expect(launchSetupExpected([missing, codex({ auth: null })])).toMatchObject({
      opensProviders: false,
      undecided: true,
    })
  })
})

describe('the key a request to the model carried', () => {
  it('is the fixture’s only when the whole header is', () => {
    expect(credentialSeen('Bearer sk-fixture', 'sk-fixture')).toBe('expected')
    expect(credentialSeen('Bearer sk-other', 'sk-fixture')).toBe('other')
    expect(credentialSeen('Bearer sk-fixture-and-more', 'sk-fixture')).toBe('other')
    expect(credentialSeen('sk-fixture', 'sk-fixture')).toBe('other')
    expect(credentialSeen(undefined, 'sk-fixture')).toBe('missing')
    expect(credentialSeen('  ', 'sk-fixture')).toBe('missing')
  })
})

describe('the recovery copies, told apart by the version that made each', () => {
  const copy = (folder, appVersion, digest = `bytes of ${folder}`) => ({
    folder,
    manifest: appVersion === undefined ? null : { madeBy: { appVersion, build: 'b' } },
    digest,
  })
  const beta = copy('b1', '0.0.0')
  const none = { made: [], others: [], unread: [], gone: [], changed: [] }

  it('finds the candidate’s one copy beside the one the beta left, which stays as it was', () => {
    const candidate = copy('c1', '0.1.0')
    expect(copiesSince([beta], [beta, candidate], '0.1.0')).toEqual({
      ...none,
      made: ['c1'],
      same: false,
    })
    expect(copiesSince([beta], [candidate, beta], '0.1.0').made).toEqual(['c1'])
  })

  it('reads the copies the beta left as the beta’s, by its own version', () => {
    expect(copiesSince([], [beta], '0.0.0')).toEqual({ ...none, made: ['b1'], same: false })
    expect(copiesSince([], [], '0.0.0')).toEqual({ ...none, same: true })
  })

  it('counts every copy the version made, so two are not taken for one', () => {
    expect(
      copiesSince([beta], [beta, copy('c1', '0.1.0'), copy('c2', '0.1.0')], '0.1.0').made,
    ).toEqual(['c1', 'c2'])
  })

  it('keeps apart a copy another version made and one that names no version', () => {
    const since = copiesSince(
      [beta],
      [
        beta,
        copy('c1', '0.1.0'),
        copy('o1', '0.0.9'),
        copy('u1'),
        { folder: 'u2', manifest: { madeBy: { appVersion: '' } }, digest: 'x' },
        { folder: 'u3', manifest: { madeBy: null }, digest: 'x' },
      ],
      '0.1.0',
    )
    expect(since).toEqual({
      ...none,
      made: ['c1'],
      others: ['o1'],
      unread: ['u1', 'u2', 'u3'],
      same: false,
    })
  })

  it('finds a copy that went, one whose bytes changed and one that can no longer be read', () => {
    const kept = copy('k1', '0.1.0')
    const before = [beta, kept, copy('g1', '0.1.0')]
    expect(
      copiesSince(
        before,
        [
          { ...beta, digest: 'other bytes' },
          { ...kept, digest: null },
        ],
        '0.1.0',
      ),
    ).toEqual({ ...none, gone: ['g1'], changed: ['b1', 'k1'], same: false })
  })

  it('is the same only when nothing came, went or changed', () => {
    const before = [beta, copy('c1', '0.1.0')]
    expect(
      copiesSince(
        before,
        before.map((one) => ({ ...one })),
        '0.1.0',
      ),
    ).toEqual({
      ...none,
      same: true,
    })
    const unreadable = [{ ...beta, digest: null }]
    expect(copiesSince(unreadable, unreadable, '0.1.0').same).toBe(false)
  })
})

describe('the Keychain entry a Mac seals saved keys with', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'apps/desktop/package.json'), 'utf8'))
  const printed = (service, account) =>
    [
      'keychain: "/Users/runner/Library/Keychains/login.keychain-db"',
      'version: 512',
      'class: "genp"',
      'attributes:',
      `    0x00000007 <blob>="${service}"`,
      '    0x00000008 <blob>=<NULL>',
      `    "acct"<blob>="${account}"`,
      '    "cdat"<timedate>=0x32303236313030383031323334355A00  "20261008012345Z\\000"',
      '    "crtr"<uint32>=<NULL>',
      '    "mdat"<timedate>=0x32303236313030383031323334365A00  "20261008012346Z\\000"',
      `    "svce"<blob>="${service}"`,
      '    "type"<uint32>=<NULL>',
    ].join('\n')

  it('is named after the app, which the candidate reads from the package: no name is set', () => {
    expect(runnerSource()).toContain("join(REPO, 'apps', 'desktop', 'package.json')")
    expect(pkg.productName).toBeUndefined()
    expect(APP_NAMES_BEFORE).toEqual([pkg.name])
    expect(keychainEntryFor(APP_NAMES_BEFORE[0])).toEqual({
      service: '@brobot2/desktop Safe Storage',
      account: '@brobot2/desktop Key',
    })
  })

  it('is described by its attributes only: its service, account and dates', () => {
    expect(
      keychainAttributes(printed('@brobot2/desktop Safe Storage', '@brobot2/desktop Key')),
    ).toEqual({
      service: '@brobot2/desktop Safe Storage',
      account: '@brobot2/desktop Key',
      created: '20261008012345Z',
      modified: '20261008012346Z',
    })
    expect(
      keychainAttributes(
        'security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain.',
      ),
    ).toBeNull()
    expect(keychainAttributes('    "svce"<blob>="@brobot2/desktop Safe Storage"')).toBeNull()
    expect(keychainAttributes('')).toBeNull()
  })

  it('is asked of `security` with no password: the check never passes -w or -g', () => {
    const asked = [...RUNNER_FILES, 'lib/mac-update-test.mjs'].flatMap((path) => {
      const source = readFileSync(join(ROOT, 'scripts', path), 'utf8')
      return [...source.matchAll(/(?:spawnSync|run)\('\/usr\/bin\/security', \[([^\]]*)\]/g)]
    })
    expect(asked.map(([, argv]) => argv)).toEqual(["'find-generic-password', '-s', service"])
  })
})
