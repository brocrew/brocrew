param([int]$id, [string]$words, [switch]$save, [switch]$only)
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class W { public delegate bool E(IntPtr h, IntPtr p);
 [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr h, E e, IntPtr p);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
 [DllImport("user32.dll", CharSet=CharSet.Unicode, EntryPoint="SendMessageW")] public static extern IntPtr Text(IntPtr h, uint m, IntPtr w, StringBuilder l);
 public static IntPtr Field(IntPtr top) { IntPtr f = IntPtr.Zero; EnumChildWindows(top, (h, p) => { var s = new StringBuilder(80); GetClassName(h, s, 80); if (s.ToString().StartsWith("RICHEDIT", StringComparison.OrdinalIgnoreCase)) { f = h; return false; } return true; }, IntPtr.Zero); return f; } }
'@
$top = (Get-Process -Id $id).MainWindowHandle; $field = [W]::Field($top)
if (-not $only) { [void][W]::SendMessage($field, 0xB1, [IntPtr]100000, [IntPtr]100000); foreach ($c in $words.ToCharArray()) { [void][W]::SendMessage($field, 0x102, [IntPtr][int]$c, [IntPtr]1) }; if ($save) { [void][W]::SendMessage($top, 0x111, [IntPtr]0xE103, [IntPtr]0); Start-Sleep -Milliseconds 700 } }
$s = New-Object Text.StringBuilder 2000; [void][W]::Text($field, 0xD, [IntPtr]2000, $s); $s.ToString().Trim()
