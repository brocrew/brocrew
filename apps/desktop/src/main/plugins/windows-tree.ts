import { endWindowsProcessScript, fileTimeOf } from '@brobot2/shared/windows-process-identity'
import {
  readWindowsProcessTable,
  windowsProcessTableCommand,
  windowsProcessTableScript,
} from '@brobot2/shared/windows-process-table'
import { powershellPath } from '../../../resources/plugin-host/process-groups.mjs'

/**
 * On Windows, after a guardian is lost: ends every process it started and everything they started,
 * found in the process table by parent and creation time, and waits until none of them runs. A
 * child counts when it was created after its parent, and, under a parent no longer running, no
 * later than a reading last saw that parent: a number reused since belongs to a stranger. Its
 * keeper is among them, and its exit closes the job, which ends the rest. True only once a reading
 * finds none of them running; false when the table cannot be read or one outlives `ms`. A reading
 * counts only when it read without any error and lists this reader itself and the process that
 * started it: an empty or partial table is no evidence that something is gone. `readCommand`
 * replaces the reading's PowerShell expression, for tests that simulate a failing one.
 */
export function endWindowsTree(
  rootPid: number,
  startedMs: number,
  endedMs: number,
  ms = 15000,
  options: { readCommand?: string } = {},
): Promise<boolean> {
  const program = powershellPath()
  if (!program || !Number.isSafeInteger(rootPid) || rootPid <= 4) return Promise.resolve(false)
  const from = fileTimeOf(startedMs - 2000),
    until = fileTimeOf(endedMs + 2000)
  const project =
    'ForEach-Object { [pscustomobject]@{ Id = [int]$_.ProcessId; ' +
    'Parent = [int]$_.ParentProcessId; Born = $(if ($_.CreationDate) { $_.CreationDate.ToFileTimeUtc() } else { 0 }) } }'
  const read =
    options.readCommand == null
      ? windowsProcessTableScript(project, { stopOnError: true })
      : `${options.readCommand} | ${project}`
  const command =
    "$ErrorActionPreference = 'Stop'; try { " +
    `$root = ${rootPid}; $from = [long]${from}; $until = [long]${until}; ` +
    `$deadline = [DateTime]::UtcNow.AddMilliseconds(${Math.max(0, Math.trunc(ms))}); ` +
    '$known = @{}; $seen = @{}; ' +
    'do { $now = [DateTime]::UtcNow.ToFileTimeUtc(); ' +
    '$Error.Clear(); ' +
    `$all = @(${read}); ` +
    // A reading that raised anything, or that does not list this reader and its parent, is partial.
    "if ($Error.Count -gt 0) { 'unreadable'; exit }; " +
    '$me = @($all | Where-Object { $_.Id -eq $PID }); ' +
    "if ($me.Count -ne 1 -or @($all | Where-Object { $_.Id -eq $me[0].Parent }).Count -ne 1) { 'unreadable'; exit }; " +
    '$live = @{}; foreach ($p in $all) { $live["$($p.Id):$($p.Born)"] = $true }; ' +
    'foreach ($k in @($known.Keys)) { if ($live.ContainsKey($k)) { $seen[$k] = $now } }; ' +
    '$grew = $true; while ($grew) { $grew = $false; foreach ($p in $all) { $key = "$($p.Id):$($p.Born)"; if ($known.ContainsKey($key)) { continue }; ' +
    '$under = ($p.Parent -eq $root -and $p.Born -ge $from -and $p.Born -le $until); ' +
    'if (-not $under) { foreach ($k in @($known.Keys)) { $q = $known[$k]; if ($p.Parent -eq $q.Id -and $p.Born -ge $q.Born -and $p.Born -le $seen[$k]) { $under = $true; break } } }; ' +
    'if ($under) { $known[$key] = $p; $seen[$key] = $now; $grew = $true } } }; ' +
    '$running = @($known.Keys | Where-Object { $live.ContainsKey($_) }); ' +
    "if ($running.Count -eq 0) { 'gone'; exit }; " +
    'foreach ($k in $running) { $p = $known[$k]; try { $h = [System.Diagnostics.Process]::GetProcessById($p.Id); ' +
    endWindowsProcessScript('$h', '$p.Born') +
    ' } catch { } }; ' +
    'Start-Sleep -Milliseconds 250 } while ([DateTime]::UtcNow -lt $deadline); ' +
    "'alive' } catch { 'unreadable' }"
  return new Promise((resolve) => {
    readWindowsProcessTable(
      windowsProcessTableCommand(command, { file: program, noLogo: true }),
      { timeout: ms + 30_000, maxBuffer: 4096 },
      // Only the one word, alone, and nothing on standard error, is proof.
      (error, stdout, stderr) =>
        resolve(!error && stdout.trim() === 'gone' && String(stderr).trim() === ''),
    )
  })
}
