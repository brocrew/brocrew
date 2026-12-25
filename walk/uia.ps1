# Lists top-level windows (name, process name), and can press a button in one of them.
param([string]$Press = '', [string]$InWindow = '', [string]$Dump = '')
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$root = [System.Windows.Automation.AutomationElement]::RootElement
$wins = $root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
$out = @()
foreach ($w in $wins) {
  $name = $w.Current.Name
  if ([string]::IsNullOrWhiteSpace($name)) { continue }
  $proc = try { (Get-Process -Id $w.Current.ProcessId -ErrorAction Stop).ProcessName } catch { '' }
  $row = [ordered]@{ window = $name; process = $proc }
  if ($Dump -and $name -match $Dump) {
    $texts = $w.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    $row.texts = @($texts | ForEach-Object { $_.Current.Name } | Where-Object { $_ } | Select-Object -Unique -First 12)
  }
  if ($Press -and $InWindow -and $name -match $InWindow) {
    $c = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, $Press)
    $b = $w.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $c)
    if ($b) { try { $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); $row.pressed = $Press } catch { $row.pressFailed = "$_" } }
  }
  $out += [pscustomobject]$row
}
$out | ConvertTo-Json -Compress -Depth 4
