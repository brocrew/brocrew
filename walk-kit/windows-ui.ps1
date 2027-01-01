param([Parameter(Mandatory)][ValidateSet("install", "close", "screen", "owners")][string]$Mode,
      [string]$Target, [string]$Output)
$ErrorActionPreference = "Stop"
if ($env:GITHUB_ACTIONS -ne "true" -or $env:RUNNER_ENVIRONMENT -ne "github-hosted") {
    throw "This script requires a disposable hosted runner."
}
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
function Save-Screen([string]$Path) {
    $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $image = [System.Drawing.Bitmap]::new($bounds.Width, $bounds.Height)
    $drawing = [System.Drawing.Graphics]::FromImage($image)
    try {
        $drawing.CopyFromScreen($bounds.X, $bounds.Y, 0, 0, $bounds.Size)
        $image.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
    } finally {
        $drawing.Dispose()
        $image.Dispose()
    }
}
if ($Mode -eq "screen") {
    Save-Screen $Output
    exit 0
}
Add-Type @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
public static class TestWindow {
    public delegate bool Callback(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] public static extern bool EnumWindows(Callback cb, IntPtr l);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint id);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetClassName(IntPtr h, StringBuilder name, int capacity);
    private static bool IsApplicationWindow(IntPtr h) {
        var name = new StringBuilder(64);
        return IsWindowVisible(h) && GetClassName(h, name, name.Capacity) > 0 &&
            name.ToString() == "Chrome_WidgetWin_1";
    }
    public static uint[] BroCrewWindowOwners() {
        var owners = new HashSet<uint>();
        EnumWindows((h, l) => {
            if (!IsApplicationWindow(h)) return true;
            uint id;
            GetWindowThreadProcessId(h, out id);
            try {
                using (var process = Process.GetProcessById((int)id)) {
                    if (process.ProcessName.Equals("BroCrew", StringComparison.OrdinalIgnoreCase))
                        owners.Add(id);
                }
            } catch (ArgumentException) {}
            return true;
        }, IntPtr.Zero);
        var result = new uint[owners.Count];
        owners.CopyTo(result);
        return result;
    }
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, int msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr h, Callback cb, IntPtr l);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr SendMessageTimeout(IntPtr h, uint message, IntPtr size, StringBuilder text, uint flags, uint timeout, out IntPtr result);
    [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr h, int id);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string kind, string title);
    public static bool IsChecked(IntPtr button) {
        IntPtr result;
        SendMessageTimeout(button, 0x00F0, IntPtr.Zero, new StringBuilder(1), 2, 1000, out result);
        return result == (IntPtr)1;
    }
    [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    public static IntPtr FindWizardButton(IntPtr wizard, string label) {
        IntPtr choice = IntPtr.Zero;
        EnumChildWindows(wizard, (h, l) => {
            var kind = new StringBuilder(32);
            var name = new StringBuilder(128);
            GetClassName(h, kind, kind.Capacity);
            IntPtr result;
            SendMessageTimeout(h, 0x000D, (IntPtr)name.Capacity, name, 2, 1000, out result);
            if (kind.ToString() == "Button" && IsWindowVisible(h) && IsWindowEnabled(h)
                && name.ToString().Replace("&", "").Trim() == label) {
                choice = h;
                return false;
            }
            return true;
        }, IntPtr.Zero);
        return choice;
    }
    public static string[] ReadWizardText(IntPtr wizard) {
        var labels = new List<string>();
        EnumChildWindows(wizard, (h, l) => {
            if (!IsWindowVisible(h)) return true;
            var kind = new StringBuilder(32);
            GetClassName(h, kind, kind.Capacity);
            if (kind.ToString() != "Static" && kind.ToString() != "Button") return true;
            var label = new StringBuilder(2048);
            IntPtr result;
            SendMessageTimeout(h, 0x000D, (IntPtr)label.Capacity, label, 2, 1000, out result);
            string words = label.ToString().Trim();
            if (words.Length != 0 && !labels.Contains(words)) labels.Add(words);
            return true;
        }, IntPtr.Zero);
        return labels.ToArray();
    }
    public static int AskToClose(uint wanted) {
        int count = 0;
        EnumWindows((h, l) => {
            uint id;
            GetWindowThreadProcessId(h, out id);
            if (id == wanted && IsApplicationWindow(h)) {
                if (PostMessage(h, 0x10, IntPtr.Zero, IntPtr.Zero)) count++;
            }
            return true;
        }, IntPtr.Zero);
        return count;
    }
}
"@
if ($Mode -eq "owners") {
    [TestWindow]::BroCrewWindowOwners()
    exit 0
}
if ($Mode -eq "close") {
    $count = [TestWindow]::AskToClose([uint32]$Target)
    if (!$count) { throw "No visible app window to close." }
    exit 0
}

$installer = Start-Process -FilePath $Target -PassThru
$installerName = [IO.Path]::GetFileNameWithoutExtension($Target)
$lastAction = ''
$screenNumber = 0
$finished = $false
$end = (Get-Date).AddMinutes(3)
try {
    while ((Get-Date) -lt $end) {
        $installer.Refresh()
        if ($installer.HasExited -and $finished) {
            if ($installer.ExitCode -ne 0) { throw "Installer exited with code $($installer.ExitCode)." }
            Write-Output 'Visible installer reached Finish and quit.'
            exit 0
        }
        $window = Get-Process -ErrorAction SilentlyContinue | Where-Object {
            ($_.Id -eq $installer.Id -or $_.ProcessName -eq $installerName) -and
                $_.MainWindowTitle -match 'BroCrew.*Setup|Setup.*BroCrew'
        } | Select-Object -First 1
        if (!$window) {
            Start-Sleep -Milliseconds 600
            continue
        }
        $handle = $window.MainWindowHandle
        foreach ($label in @('Next >','Next','Install','Finish','I Agree')) {
            $button = [TestWindow]::FindWizardButton($handle, $label)
            if ($button -eq [IntPtr]::Zero) { continue }
            $action = "$button $label"
            if ($lastAction -eq $action) { break }
            $screenNumber++
            $lastAction = $action
            Save-Screen (Join-Path $Output ("installer-{0}.png" -f $screenNumber))
            Write-Output "Wizard screen $screenNumber"
            [TestWindow]::ReadWizardText($handle) | ForEach-Object { Write-Output $_ }
            Write-Output "Visible installer button: $label"
            if ($label -eq 'Finish') {
                $pageHandle = [TestWindow]::FindWindowEx($handle, [IntPtr]::Zero, '#32770', [NullString]::Value)
                $launch = [TestWindow]::GetDlgItem($pageHandle, 1203)
                if ($launch -eq [IntPtr]::Zero -or ![TestWindow]::IsWindowVisible($launch)) {
                    $launch = [TestWindow]::FindWizardButton($handle, 'Run BroCrew')
                }
                if ($launch -ne [IntPtr]::Zero -and [TestWindow]::IsChecked($launch)) {
                    [void][TestWindow]::PostMessage($launch, 0x00F1, [IntPtr]::Zero, [IntPtr]::Zero)
                }
                $finished = $true
            }
            [void][TestWindow]::SetForegroundWindow($handle)
            if ($button -eq [TestWindow]::GetDlgItem($handle, 1)) {
                [void][TestWindow]::PostMessage($handle, 0x0111, [IntPtr]1, $button)
            } else {
                [void][TestWindow]::PostMessage($button, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero)
            }
            break
        }
        Start-Sleep -Milliseconds 700
    }
    Save-Screen (Join-Path $Output 'installer-timeout.png')
    throw 'The visible installer did not finish.'
} finally {
    $installer.Refresh()
    if (!$installer.HasExited) { Stop-Process -Id $installer.Id }
}
