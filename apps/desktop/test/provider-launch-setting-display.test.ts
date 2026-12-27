import { afterEach, describe, expect, it, vi } from 'vitest'
import { given as claude } from '../src/main/providers/claude/given'
import { given as codex } from '../src/main/providers/codex/given'
import {
  launchSettingDisplay,
  launchSettingsAtRead,
} from '../src/main/runtime/launch-settings-at-read'
import { settingRows, modeDiffersFromCopy } from '../src/renderer/src/lib/launch-settings'
import { F093World } from './lib/f093-host'

const captured = { approval: 'ask' as const, planning: false }

describe('provider launch-setting display at the read', () => {
  let world: F093World | undefined
  afterEach(async () => {
    await world?.dispose()
    world = undefined
  })

  it('the actual host read supplies words alongside unchanged kept launch values', async () => {
    world = new F093World()
    const host = world.buildHost()
    const session = await world.open(host, 'claude', 'fern')
    const read = await host.whatThisAgentWasGiven(session)
    expect(read.launchSettings).toEqual({
      recorded: true,
      settings: [{ key: 'approval', atLaunch: 'auto', now: 'auto' }],
    })
    expect(read.launchSettingDisplay?.rows).toEqual([
      { key: 'approval', label: 'Approval', words: 'Runs without asking.', lines: [] },
    ])
    expect(settingRows(read.launchSettingDisplay)).toBe(read.launchSettingDisplay?.rows)
  })
  it.each([
    ['codex', 'darwin', 'Edits this folder without asking. Asks before most other changes.'],
    ['codex', 'win32', 'Asks for permission when needed. Some commands can run without asking.'],
    ['claude', 'darwin', 'Asks before acting.'],
  ] as const)('says what Ask does for %s on %s', async (provider, platform, words) => {
    world = new F093World()
    const host = world.buildHost()
    const session = await world.open(host, provider, 'fern', { approvalMode: 'ask' })
    const own = Object.getOwnPropertyDescriptor(process, 'platform')!
    Object.defineProperty(process, 'platform', { ...own, value: platform })
    try {
      const read = await host.whatThisAgentWasGiven(session)
      expect(read.launchSettingDisplay?.rows.find((row) => row.key === 'approval')).toEqual({
        key: 'approval',
        label: 'Approval',
        words,
        lines: [],
      })
    } finally {
      Object.defineProperty(process, 'platform', own)
    }
  })

  it('says what Ask does for an agent on a server, whatever this computer is', async () => {
    world = new F093World()
    const host = world.buildHost()
    const session = await world.open(host, 'codex', 'fern', { approvalMode: 'ask' })
    vi.spyOn(
      host as unknown as { runsOnAServer(id: string): boolean },
      'runsOnAServer',
    ).mockReturnValue(true)
    const read = await host.whatThisAgentWasGiven(session)
    expect(read.launchSettingDisplay?.rows.find((row) => row.key === 'approval')?.words).toBe(
      'Edits this folder without asking. Asks before most other changes.',
    )
  })

  it.each([
    [
      claude,
      'settings-sources',
      [],
      'Settings files',
      'Off. This app adds the instruction files itself.',
      [],
    ],
    [
      claude,
      'settings-sources',
      ['user', 'project'],
      'Settings files',
      'Reads user and project.',
      [],
    ],
    [
      claude,
      'built-in-tools',
      ['preset:default', 'Fern'],
      'Built-in tools',
      'Default tools, plus Fern.',
      [],
    ],
    [
      claude,
      'memory-folder',
      '/fictional/fern',
      'Memory',
      'On, in this profile’s memory folder.',
      ['/fictional/fern'],
    ],
    [claude, 'denied-tools', [], 'Not allowed', 'None.', []],
    [claude, 'connectors', false, 'Account connectors', 'Off.', []],
    [claude, 'attribution', 'set', 'Commit signatures', 'Set by this app.', []],
    [
      codex,
      'approval-sandbox',
      ['sandbox=workspace-write'],
      'Approval and files',
      '',
      ['sandbox=workspace-write'],
    ],
    [codex, 'memory', null, 'Memory', 'Couldn’t be read.', []],
    [codex, 'thread-overrides', [], 'Thread settings', 'None.', []],
    [codex, 'plan-tool', true, 'Plan tool', 'Enabled.', []],
    [codex, 'collaboration-mode', 'default', 'Plan', 'Default.', []],
    [claude, 'mode', 'default', 'Plan', 'Off.', []],
    [claude, 'tools-off', [], 'Turned off', 'None.', []],
    [codex, 'tools-left-on', ['fern_input'], 'Left on', 'fern_input (no switch).', []],
  ] as const)('keeps native words for %s %s', (policy, key, value, label, words, lines) => {
    const display = launchSettingDisplay(
      { recorded: true, settings: [{ key, atLaunch: value }] },
      policy,
      captured,
    )
    expect(display.rows).toEqual([{ key, label, words, lines }])
    expect(settingRows(display)).toBe(display.rows)
  })

  it('keeps old recorded nulls distinct from missing records, and changed sentences in order', () => {
    const settings = {
      recorded: false,
      settings: [{ key: 'approval' as const, atLaunch: null, now: 'auto' }],
    }
    expect(launchSettingDisplay(settings, claude, captured)).toEqual({
      rows: [
        {
          key: 'approval',
          label: 'Approval',
          words: 'Not recorded. Now: Runs without asking.',
          lines: [],
        },
      ],
      modeDiffersFromCopy: false,
    })
    expect(
      launchSettingDisplay(
        {
          recorded: true,
          settings: [
            { key: 'approval', atLaunch: 'auto', now: 'ask' },
            { key: 'mode', atLaunch: 'default', now: 'plan' },
          ],
        },
        claude,
        captured,
      ),
    ).toEqual({
      rows: [
        {
          key: 'approval',
          label: 'Approval',
          words: 'At launch: Runs without asking. Now: Asks before acting.',
          lines: [],
        },
        { key: 'mode', label: 'Plan', words: 'At launch: Off. Now: Plan mode.', lines: [] },
      ],
      modeDiffersFromCopy: true,
    })
  })

  it('uses fictional supplied facts with their receiver, without client key interpretation', () => {
    const policy = {
      planningKey: 'mode' as const,
      prefix: 'Fern',
      launchSetting(this: { prefix: string }) {
        return { label: this.prefix, words: 'Supplied words.', lines: ['opaque'] }
      },
    }
    const raw = { recorded: true, settings: [{ key: 'settings-sources' as const, atLaunch: [] }] }
    const display = launchSettingDisplay(raw, policy, undefined)
    expect(settingRows(display)).toEqual([
      { key: 'settings-sources', label: 'Fern', words: 'Supplied words.', lines: ['opaque'] },
    ])
    const given = {
      launchSettings: raw,
      launchSettingDisplay: { ...display, modeDiffersFromCopy: true },
    }
    expect(modeDiffersFromCopy(given)).toBe(true)
  })

  it('retains raw unknown values and absent optional policy facts without native guesses', () => {
    expect(
      launchSettingsAtRead(
        undefined,
        claude,
        { approval: null, planning: null },
        undefined,
        'Asks before acting.',
      ).launchSettings,
    ).toEqual({
      recorded: false,
      settings: [
        { key: 'approval', atLaunch: null, now: null },
        { key: 'mode', atLaunch: null, now: null },
      ],
    })
    const settings = {
      recorded: true,
      settings: [
        { key: 'settings-sources' as const, atLaunch: 'future-format' },
        { key: 'memory' as const, atLaunch: null },
      ],
    }
    expect(launchSettingDisplay(settings, {}, undefined).rows).toEqual([
      { key: 'settings-sources', label: 'settings-sources', words: 'future-format.', lines: [] },
      { key: 'memory', label: 'memory', words: 'unknown.', lines: [] },
    ])
    expect(
      launchSettingDisplay(
        { recorded: true, settings: [{ key: 'settings-sources', atLaunch: 'future-format' }] },
        claude,
        undefined,
      ).rows[0],
    ).toEqual({
      key: 'settings-sources',
      label: 'Settings files',
      words: 'future-format.',
      lines: [],
    })
    expect(settingRows(undefined)).toEqual([])
  })
})
