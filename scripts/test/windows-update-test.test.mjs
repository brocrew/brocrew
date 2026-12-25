import { describe, expect, it } from 'vitest'
import {
  broBotEntries,
  cameBack,
  installFolderOf,
  mainProcesses,
  rowsOf,
} from '../lib/windows-update-test.mjs'

/** How the Windows update check reads Windows: PowerShell's rows, the Apps entries and processes. */

describe('how the run reads Windows and the app', () => {
  it('⚑ PowerShell answers one row as an object and none as nothing: always a list', () => {
    expect(rowsOf('')).toEqual([])
    expect(rowsOf('{"a":1}')).toEqual([{ a: 1 }])
    expect(rowsOf('[{"a":1},{"a":2}]')).toHaveLength(2)
  })

  it('⚑ the Apps entries that are BroCrew’s, and its main processes, not Electron’s helpers', () => {
    expect(
      broBotEntries([
        { DisplayName: 'BroCrew 0.0.1-test.1', DisplayVersion: '1' },
        { DisplayName: 'Git', DisplayVersion: '2' },
        { DisplayName: null },
      ]),
    ).toEqual([{ DisplayName: 'BroCrew 0.0.1-test.1', DisplayVersion: '1' }])
    expect(
      mainProcesses([
        { ProcessId: 1, CommandLine: '"C:\\B\\BroCrew.exe" --updated' },
        { ProcessId: 2, CommandLine: '"C:\\B\\BroCrew.exe" --type=renderer' },
        { ProcessId: 3, CommandLine: null },
      ]).map((row) => row.ProcessId),
    ).toEqual([1, 3])
  })

  it('⚑ where an Apps entry is installed: its InstallLocation, else its uninstaller’s folder', () => {
    expect(installFolderOf({ InstallLocation: 'C:\\P\\BroCrew\\' })).toBe('C:\\P\\BroCrew')
    expect(
      installFolderOf({
        InstallLocation: null,
        UninstallString:
          '"C:\\Users\\r\\AppData\\Local\\Programs\\BroCrew\\Uninstall BroCrew.exe" /currentuser',
      }),
    ).toBe('C:\\Users\\r\\AppData\\Local\\Programs\\BroCrew')
    expect(installFolderOf({ InstallLocation: null })).toBeNull()
  })
})

describe('the BroCrew the update started again', () => {
  const exe = '"C:\\Users\\r\\AppData\\Local\\Programs\\BroCrew\\BroCrew.exe"'
  const folder = 'C:\\Users\\r\\BroBot workspaces\\Research one'

  it('🔴 the default workspace: the one the installer started (`--updated`); another: the one on that folder', () => {
    const rows = [
      { ProcessId: 1, CommandLine: `${exe} --updated` },
      { ProcessId: 2, CommandLine: `${exe} "--user-data-dir=${folder}"` },
      { ProcessId: 3, CommandLine: `${exe} --type=renderer "--user-data-dir=${folder}"` },
    ]
    expect(cameBack(rows, null)).toMatchObject({ ProcessId: 1, exact: true })
    expect(cameBack(rows, folder)).toMatchObject({
      ProcessId: 2,
      exact: true,
      args: [`--user-data-dir=${folder}`],
    })
    expect(cameBack(rows.slice(0, 1), folder)).toBeNull()
  })

  it('⛔ a relaunch with anything more than its way back is caught', () => {
    expect(
      cameBack([{ ProcessId: 6, CommandLine: `${exe} "--user-data-dir=${folder}" /NCRC` }], folder),
    ).toMatchObject({ exact: false, args: [`--user-data-dir=${folder}`, '/NCRC'] })
  })
})
