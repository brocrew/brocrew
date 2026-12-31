import { execFile } from 'node:child_process'
import { powershellPath } from '../../../resources/plugin-host/process-groups.mjs'

/**
 * Asked in PowerShell, since only Windows knows a drive's Recycle Bin: how much it takes in MB,
 * whether it is switched off, and what lies in it by its own records, whose second eight bytes are
 * an item's size.
 */
const ASK = `$ErrorActionPreference = 'Stop'
$volume = (Get-Volume -DriveLetter $env:BROCREW_DRIVE).UniqueId -replace '.*({.*}).*', '$1'
$key = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\BitBucket\\Volume\\' + $volume
$bin = Get-ItemProperty -LiteralPath $key -ErrorAction SilentlyContinue
if ($null -eq $bin.MaxCapacity -and -not $bin.NukeOnDelete) {
  # A read from the Shell materializes the default quota for a drive Windows has not initialized.
  Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;

public static class RecycleBinDefaults {
  [StructLayout(LayoutKind.Sequential)]
  private struct BinInfo {
    internal uint Size;
    internal long UsedBytes;
    internal long Items;
  }

  [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
  private static extern int SHQueryRecycleBinW(string path, ref BinInfo info);

  public static int Read(string path) {
    var info = new BinInfo { Size = (uint)Marshal.SizeOf(typeof(BinInfo)) };
    return SHQueryRecycleBinW(path, ref info);
  }
}
'@
  if ([RecycleBinDefaults]::Read($env:BROCREW_DRIVE + ':\\') -ne 0) { return }
  $bin = Get-ItemProperty -LiteralPath $key
}
$mine = $env:BROCREW_DRIVE + ':\\$Recycle.Bin\\' + [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$used = 0
if (Test-Path -LiteralPath $mine) {
  foreach ($one in Get-ChildItem -LiteralPath $mine -Force -Filter '$I*') {
    $used += [BitConverter]::ToInt64([IO.File]::ReadAllBytes($one.FullName), 8)
  }
}
"$($bin.MaxCapacity) $($bin.NukeOnDelete) $used"`

const MB = 1024 * 1024

/** The bytes left by one answer; 0 when the bin is off or the answer says nothing. */
export function roomFrom(answer: string): number {
  const said = /^(\d+) (\d*) (\d+)$/.exec(answer.trim())
  if (said === null || (said[2] !== '' && said[2] !== '0')) return 0
  // The bin counts whole MB, and its records and the system's own files a little on top.
  return Math.max(0, (Number(said[1]) - 1) * MB - Number(said[3]))
}

/**
 * What still fits in the Recycle Bin of a path's drive. Past that, Windows makes room without a word
 * by deleting what has been in it longest, the person's own things included.
 */
export function roomInTheWindowsBin(path: string): Promise<number> {
  const drive = /^([a-z]):/i.exec(path)?.[1]
  const powershell = powershellPath()
  if (drive === undefined || !powershell) return Promise.resolve(0)
  return new Promise((resolve) => {
    execFile(
      powershell,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', ASK],
      { env: { ...process.env, BROCREW_DRIVE: drive }, timeout: 60_000, windowsHide: true },
      (error, answer) => resolve(error ? 0 : roomFrom(answer)),
    )
  })
}
