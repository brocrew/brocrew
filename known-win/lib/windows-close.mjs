// Asks a Windows app to close as its close button does, for the checks that run one on a hosted
// runner. Node built-ins only.
import { spawnSync } from 'node:child_process'
import { rowsOf } from './windows-update-test.mjs'

/** Every top-level window of a process, front to back, and a message posted to one, for PowerShell. */
const USER32 = `$source = @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class UpgradeWindows {
  public delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(Each e, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint relation);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint message, IntPtr w, IntPtr l);
  public static List<string[]> Of(uint wanted) {
    var rows = new List<string[]>();
    EnumWindows((h, l) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (pid == wanted) {
        var kind = new StringBuilder(256); var title = new StringBuilder(256);
        GetClassName(h, kind, 256); GetWindowText(h, title, 256);
        rows.Add(new string[] { h.ToInt64().ToString(), kind.ToString(), title.ToString(),
          IsWindowVisible(h).ToString(), IsWindowEnabled(h).ToString(), GetWindow(h, 4).ToInt64().ToString() });
      }
      return true;
    }, IntPtr.Zero);
    return rows;
  }
}
'@
Add-Type -TypeDefinition $source`

/**
 * Ask a Windows app to close as its close button does: WM_CLOSE to each titled window of `pid`, and
 * say which. ⛔ Not `taskkill`, which posts to whichever top-level window is in front: Chromium
 * sometimes keeps an untitled one of its own there, and the app never hears.
 */
export function askTheAppToClose(pid) {
  const script = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    USER32,
    `$asked = @(foreach ($r in [UpgradeWindows]::Of(${String(pid)})) { if ($r[1] -eq 'Chrome_WidgetWin_1' -and $r[2] -ne '' -and $r[5] -eq '0') { [void][UpgradeWindows]::PostMessage([IntPtr][long]$r[0], 0x10, [IntPtr]::Zero, [IntPtr]::Zero); [pscustomobject]@{ handle = $r[0]; title = $r[2] } } })`,
    'ConvertTo-Json -Compress -InputObject $asked',
    'exit 0',
  ].join('\n')
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  const asked = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    { encoding: 'utf8', timeout: 60_000, windowsHide: true },
  )
  if (asked.status !== 0)
    throw new Error(
      `PowerShell could not ask pid ${String(pid)} to close (exit ${String(asked.status)}): ${`${asked.stderr ?? ''}${asked.stdout ?? ''}`.trim().slice(0, 600)}`,
    )
  return rowsOf(asked.stdout)
}
