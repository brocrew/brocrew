param(
    [string]$MakeNsis = "${env:ProgramFiles(x86)}\NSIS\makensis.exe",
    [string]$InstalledAppDirectory
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path "$PSScriptRoot\..\..").Path
$work = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
New-Item -ItemType Directory $work | Out-Null

Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class InstallerDialog {
    public static bool SawFailure;
    delegate bool EnumProc(IntPtr window, IntPtr ignored);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback, IntPtr ignored);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc callback, IntPtr ignored);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int max);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr wparam, StringBuilder text);
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr wparam, IntPtr lparam);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    public static string Dismiss(int pid) {
        string found = "";
        EnumWindows((window, ignored) => {
            uint owner;
            GetWindowThreadProcessId(window, out owner);
            var name = new StringBuilder(256);
            GetClassName(window, name, name.Capacity);
            if (owner != pid || name.ToString() != "#32770") return true;
            string message = "";
            IntPtr button = IntPtr.Zero;
            EnumChildWindows(window, (child, unused) => {
                var text = new StringBuilder(1024);
                SendMessage(child, 0xD, new IntPtr(text.Capacity), text);
                message += text.ToString() + "\n";
                var childClass = new StringBuilder(256);
                GetClassName(child, childClass, childClass.Capacity);
                if (childClass.ToString() == "Button" && text.ToString() == "OK" && IsWindowVisible(child)) button = child;
                return true;
            }, IntPtr.Zero);
            found += "visible=" + IsWindowVisible(window) + "; " + message;
            if (IsWindowVisible(window) && message.Contains("Codex could not run. Reinstall BroCrew.")) {
                SawFailure = true;
                if (button != IntPtr.Zero && IsWindowEnabled(button)) {
                    SetForegroundWindow(window);
                    SendMessage(button, 0xF5, IntPtr.Zero, IntPtr.Zero);
                }
            }
            return true;
        }, IntPtr.Zero);
        return found;
    }
}
'@

try {
    $receipt = Join-Path $work 'invocation.txt'
    $escapedReceipt = $receipt.Replace('"', '""')
    @"
using System;
using System.IO;
class Codex {
    static int Main(string[] args) {
        var marker = Guid.NewGuid().ToString();
        File.WriteAllText(Path.Combine(Environment.GetEnvironmentVariable("HOME"), marker), marker);
        var sameDirectory = File.Exists(marker) && File.ReadAllText(marker) == marker;
        var result = File.Exists(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "fail")) ? 42 : 0;
        Console.WriteLine("codex-cli 1.2.3");
        File.WriteAllLines(@"$escapedReceipt", new[] {
            string.Join(" ", args), Environment.GetEnvironmentVariable("HOME"),
            Environment.GetEnvironmentVariable("USERPROFILE"), Environment.GetEnvironmentVariable("CODEX_HOME"),
            sameDirectory.ToString(), Environment.GetEnvironmentVariable("INSTALLER_TEST_PRIVATE") ?? "absent",
            result.ToString()
        });
        return result;
    }
}
"@ | Set-Content (Join-Path $work 'codex.cs')
    & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /out:"$work\codex.exe" "$work\codex.cs"
    if ($LASTEXITCODE -ne 0) { throw 'Could not compile the stand-in.' }
    $buildResources = "$repo\apps\desktop\build"
    @"
Unicode true
Name "Installer completion test"
OutFile "$work\setup.exe"
RequestExecutionLevel user
SilentInstall normal
AutoCloseWindow true
Page instfiles
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!define BUILD_RESOURCES_DIR "$buildResources"
!define APP_EXECUTABLE_FILENAME "BroCrew.exe"
!macro TestReopen result executable verb args
  FileOpen `$9 "`$INSTDIR\reopened" w
  FileClose `$9
!macroend
!define StdUtils.ExecShellAsUser '!insertmacro TestReopen'
!include "$buildResources\installer.nsh"
Section
  InitPluginsDir
  !insertmacro customInstall
  FileOpen `$9 "`$INSTDIR\completed" w
  FileClose `$9
SectionEnd
"@ | Set-Content (Join-Path $work 'test.nsi')
    & $MakeNsis /V2 "$work\test.nsi"
    if ($LASTEXITCODE -ne 0) { throw 'Could not compile the installer harness.' }

    # The first install on a fresh runner is slow: on hosted Windows the first one took 6 to 11 s
    # against about 0.4 s for every later one, and over 30 s on a slow runner. Its time went before
    # the installer's Codex check reached its first line; that check run on its own took 0.5 s.
    # Install once, untimed, before the timed installs, so the deadline below times the installer
    # and not that first install. It must refuse its cut-short stand-in, as the installer does.
    $first = Join-Path $work 'first install'
    $firstBin = Join-Path $first 'resources\codex-vendor\x86_64-pc-windows-msvc\bin'
    New-Item -ItemType Directory $firstBin -Force | Out-Null
    [IO.File]::WriteAllBytes("$firstBin\codex.exe", [IO.File]::ReadAllBytes("$work\codex.exe")[0..511])
    $warm = Start-Process "$work\setup.exe" -ArgumentList @('/S', "/D=$first") -PassThru -Wait
    if ($warm.ExitCode -ne 2) { throw "The first install did not refuse a cut-short stand-in: $($warm.ExitCode)" }

    function Invoke-Install([string]$kind, [bool]$update, [bool]$silent, [string]$target = '') {
        $install = if ($target) { $target } else { Join-Path $work "$kind-$update-$silent install" }
        $bin = Join-Path $install 'resources\codex-vendor\x86_64-pc-windows-msvc\bin'
        New-Item -ItemType Directory $bin -Force | Out-Null
        if ($kind -eq 'truncated') {
            $bytes = [IO.File]::ReadAllBytes("$work\codex.exe")
            [IO.File]::WriteAllBytes("$bin\codex.exe", $bytes[0..511])
        } elseif ($kind -ne 'missing') {
            Copy-Item "$work\codex.exe" "$bin\codex.exe"
            if ($kind -eq 'nonzero') { New-Item "$bin\fail" | Out-Null }
        }
        Remove-Item $receipt -ErrorAction SilentlyContinue
        $arguments = @()
        if ($silent) { $arguments += '/S' }
        if ($update) { $arguments += @('--updated', "`"--brobot-reopen=$install`"") }
        $arguments += "/D=$install"
        $env:INSTALLER_TEST_PRIVATE = 'must-not-reach-codex'
        $child = Start-Process "$work\setup.exe" -ArgumentList $arguments -PassThru
        $dialog = ''
        [InstallerDialog]::SawFailure = $false
        try {
            $deadline = [DateTime]::UtcNow.AddSeconds(30)
            while (-not $child.WaitForExit(100)) {
                $seen = [InstallerDialog]::Dismiss($child.Id)
                if ($seen) { $dialog = $seen }
                if ([DateTime]::UtcNow -gt $deadline) {
                    $children = Get-CimInstance Win32_Process -Filter "ParentProcessId=$($child.Id)" |
                        Select-Object ProcessId, ParentProcessId, Name
                    Write-Host "Installer children: $($children | ConvertTo-Json -Compress)"
                    throw "Installer did not finish. Observed dialogs: $dialog; installer pid: $($child.Id)."
                }
            }
            $child.Refresh()
            $success = Test-Path "$install\completed"
            if ($kind -eq 'working') {
                if ($child.ExitCode -ne 0 -or -not $success) { throw "Working Codex failed: $($child.ExitCode) $dialog" }
                $lines = Get-Content $receipt
                if ($lines[0] -ne '--version' -or $lines[1] -eq '' -or
                    $lines[1] -ne $lines[2] -or $lines[1] -ne $lines[3] -or
                    $lines[4] -ne 'True' -or $lines[5] -ne 'absent') {
                    Write-Host "Stand-in invocation fields: $($lines | ConvertTo-Json -Compress)"
                    throw 'Version check was not isolated.'
                }
                if (Test-Path $lines[1]) { throw 'Temporary Codex home was left behind.' }
                if ($update -and -not (Test-Path "$install\reopened")) { throw 'Successful update did not reopen.' }
            } else {
                if ($child.ExitCode -ne 2 -or $success -or (Test-Path "$install\reopened")) {
                    throw "$kind Codex was counted as a successful install (update=$update)."
                }
                if ($kind -eq 'nonzero' -and (Get-Content $receipt)[6] -ne '42') {
                    throw 'The stand-in did not reach its deliberate nonzero return.'
                }
                if (-not $silent -and -not [InstallerDialog]::SawFailure) {
                    throw "Install failed without the visible failure message: $dialog"
                }
            }
            if ($silent -and [InstallerDialog]::SawFailure) {
                throw 'Silent install displayed a blocking failure dialog.'
            }
            Write-Host "PASS: $kind Codex; update=$update; silent=$silent; exit=$($child.ExitCode)"
        } finally {
            if (-not $child.HasExited) { $child.Kill(); $child.WaitForExit() }
            $child.Dispose()
            Remove-Item Env:INSTALLER_TEST_PRIVATE
        }
    }
    if ($InstalledAppDirectory) {
        Invoke-Install 'truncated' $true $true $InstalledAppDirectory
    } else {
        foreach ($silent in @($true, $false)) {
            Invoke-Install 'truncated' $false $silent
            Invoke-Install 'truncated' $true $silent
            Invoke-Install 'nonzero' $true $silent
            Invoke-Install 'missing' $false $silent
            Invoke-Install 'working' $false $silent
            Invoke-Install 'working' $true $silent
        }
    }
} finally {
    Remove-Item $work -Recurse -Force
}
