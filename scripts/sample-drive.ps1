param([string]$OutputFile)
$ErrorActionPreference = 'Stop'
while (-not (Test-Path "$OutputFile.done")) {
  $disk = Get-CimInstance -ClassName Win32_PerfRawData_PerfDisk_LogicalDisk -Filter "Name='C:'"
  $memory = Get-CimInstance -ClassName Win32_PerfRawData_PerfOS_Memory
  $scanner = Get-Process -Name MsMpEng -ErrorAction SilentlyContinue
  [ordered]@{
    utc = [DateTime]::UtcNow.ToString('o')
    reads = $disk.DiskReadsPersec
    readBytes = $disk.DiskReadBytesPersec
    writeBytes = $disk.DiskWriteBytesPersec
    queue = $disk.CurrentDiskQueueLength
    availableMB = $memory.AvailableMBytes
    scannerCPU = $scanner.CPU
  } | ConvertTo-Json -Compress | Add-Content -LiteralPath $OutputFile -Encoding ASCII
  Start-Sleep -Seconds 4
}
