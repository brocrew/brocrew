param([ValidateSet("off", "on", "foreground", "background", "receipt", "settings")][string]$Mode, [string]$Path)
$ErrorActionPreference = "Stop"
if ($env:GITHUB_ACTIONS -ne "true" -or $env:RUNNER_ENVIRONMENT -ne "github-hosted") {
    throw "This script requires a disposable hosted runner."
}
Add-Type -AssemblyName System.Drawing, UIAutomationClient, UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class WalkForeground {
    [StructLayout(LayoutKind.Sequential)]
    public struct WindowArea { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out WindowArea area);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern void mouse_event(uint action, int dx, int dy, uint data, IntPtr extra);
    public static WindowArea Bounds() {
        WindowArea area;
        if (!GetWindowRect(GetForegroundWindow(), out area)) throw new InvalidOperationException("Window bounds are unavailable.");
        return area;
    }
    public static void Press(int x, int y) {
        SetCursorPos(x, y);
        mouse_event(2, 0, 0, 0, IntPtr.Zero);
        mouse_event(4, 0, 0, 0, IntPtr.Zero);
    }
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint id);
    public static uint CurrentPid() {
        uint id;
        GetWindowThreadProcessId(GetForegroundWindow(), out id);
        return id;
    }
}
"@
function Blue-At([int]$X, [int]$Y) {
    $image = [System.Drawing.Bitmap]::new(1, 1)
    $drawing = [System.Drawing.Graphics]::FromImage($image)
    try {
        $drawing.CopyFromScreen($X, $Y, 0, 0, $image.Size)
        $color = $image.GetPixel(0, 0)
        return $color.B -gt ($color.R + 70) -and $color.G -gt ($color.R + 25)
    } finally {
        $drawing.Dispose()
        $image.Dispose()
    }
}

function Set-ToastPreference([bool]$Enabled) {
    Start-Process 'ms-settings:notifications'
    Start-Sleep -Seconds 5
    $process = (Get-Process -Id ([WalkForeground]::CurrentPid())).ProcessName
    if ($process -notin @('SystemSettings', 'ApplicationFrameHost')) {
        throw "Windows Notifications & actions did not come to the foreground."
    }
    $root = [System.Windows.Automation.AutomationElement]::FromHandle([WalkForeground]::GetForegroundWindow())
    $descendants = [System.Windows.Automation.TreeScope]::Descendants
    $all = [System.Windows.Automation.Condition]::TrueCondition
    foreach ($element in $root.FindAll($descendants, $all)) {
        if ($element.Current.Name -notlike '*Get notifications from apps and other senders*') { continue }
        $toggle = $null
        if ($element.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$toggle)) {
            if (($toggle.Current.ToggleState -eq 'On') -ne $Enabled) {
                $toggle.Toggle()
                Start-Sleep -Seconds 2
            }
            if (($toggle.Current.ToggleState -eq 'On') -ne $Enabled) { throw "Windows did not change its toast switch." }
            return [int]$Enabled
        }
    }

    # The desktop image is 1024 × 768 with the Settings window at its standard size.
    # Fall back to the visible switch's position only after validating its foreground window.
    $area = [WalkForeground]::Bounds()
    $width = $area.Right - $area.Left
    $height = $area.Bottom - $area.Top
    if ($width -lt 780 -or $width -gt 850 -or $height -lt 600 -or $height -gt 680) {
        throw "The Settings window was not at the verified native layout."
    }
    $x = $area.Left + 374
    $y = $area.Top + 368
    $before = Blue-At $x $y
    if (!$Enabled -and !$before) {
        throw "The blue On switch was not identified at the verified position."
    }
    if ($before -ne $Enabled) {
        [WalkForeground]::Press($x, $y)
        Start-Sleep -Seconds 2
    }
    if ((Blue-At $x $y) -ne $Enabled) { throw "The visible Windows toast switch did not reach the requested state." }
    return [int]$Enabled
}

switch ($Mode) {
    "off" { Set-ToastPreference $false }
    "on" { Set-ToastPreference $true }
    "foreground" {
        $target = [int]$Path
        [void](New-Object -ComObject WScript.Shell).AppActivate($target)
        Start-Sleep -Seconds 1
        [WalkForeground]::CurrentPid() -eq $target
    }
    "background" {
        $notepad = Start-Process notepad.exe -ArgumentList $Path -PassThru
        Start-Sleep -Seconds 2
        [void](New-Object -ComObject WScript.Shell).AppActivate($notepad.Id)
        Start-Sleep -Seconds 1
        (Get-Process -Id ([WalkForeground]::CurrentPid())).ProcessName
    }
    "settings" { Start-Process 'ms-settings:notifications' }
    "receipt" {
        Get-WinEvent -FilterHashtable @{
            LogName='Microsoft-Windows-PushNotifications-Platform/Operational'
            StartTime=(Get-Date).AddMinutes(-8)
        } -ErrorAction SilentlyContinue | Where-Object { $_.Message -match 'BroCrew|com\.brobot2\.desktop' } |
            Select-Object -First 30 TimeCreated, Id, Message | Format-List
    }
}

exit 0
