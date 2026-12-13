param([string]$Program, [string]$HomeRoot)
$ErrorActionPreference = 'Stop'
$child = New-Object System.Diagnostics.Process
try {
    New-Item -ItemType Directory -Force $HomeRoot | Out-Null
    $start = $child.StartInfo
    $start.FileName = $Program
    $start.Arguments = '--version'
    $start.WorkingDirectory = $HomeRoot
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.EnvironmentVariables.Clear()
    $start.EnvironmentVariables['HOME'] = $HomeRoot
    $start.EnvironmentVariables['USERPROFILE'] = $HomeRoot
    $start.EnvironmentVariables['CODEX_HOME'] = $HomeRoot
    $start.EnvironmentVariables['PATH'] = $env:PATH
    $start.EnvironmentVariables['SystemRoot'] = $env:SystemRoot
    $child.Start() | Out-Null
    $child.WaitForExit()
    exit $child.ExitCode
} catch {
    exit 1
} finally {
    $child.Dispose()
}
