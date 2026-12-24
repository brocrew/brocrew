// What is on a hosted Windows runner's screen, for the checks that look at an app they cannot attach
// to. Node built-ins only.
import { spawnSync } from 'node:child_process'
import { rowsOf } from './windows-update-test.mjs'

/** Runs `script` in Windows PowerShell and answers what it printed. */
export function powershell(script) {
  // UTF-8 out: Windows PowerShell writes in the console's code page otherwise, and a folder named
  // with a letter outside it would not read back as itself.
  const utf8 = '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8'
  const run = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', `${utf8}\n${script}`],
    { encoding: 'utf8', timeout: 120_000, windowsHide: true },
  )
  if (run.status !== 0)
    throw new Error(`PowerShell exited ${String(run.status)}: ${String(run.stderr).slice(0, 600)}`)
  return run.stdout
}

/** Whether process `pid` has a window on the screen that answers. */
export const showsItsWindow = (pid) =>
  rowsOf(
    powershell(
      `Get-Process -Id ${String(pid)} -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.Responding } | Select-Object Id | ConvertTo-Json -Compress; exit 0`,
    ),
  ).length === 1

/** A picture of the whole screen, as evidence of what a window nobody can attach to showed. */
export function pictureOfTheScreen(file) {
  powershell(
    [
      "$ErrorActionPreference = 'Stop'",
      'Add-Type -AssemblyName System.Windows.Forms, System.Drawing',
      '$screen = [System.Windows.Forms.SystemInformation]::VirtualScreen',
      '$picture = New-Object System.Drawing.Bitmap $screen.Width, $screen.Height',
      '$drawing = [System.Drawing.Graphics]::FromImage($picture)',
      '$drawing.CopyFromScreen($screen.Left, $screen.Top, 0, 0, $picture.Size)',
      `$picture.Save('${file.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)`,
    ].join('\n'),
  )
}
