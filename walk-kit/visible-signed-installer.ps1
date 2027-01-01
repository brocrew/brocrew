function Invoke-VisibleSignedInstaller([string]$Installer, [string]$ReceiptFolder, [string]$WizardLog) {
    if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
        throw 'The installer watcher requires a disposable hosted runner.'
    }
    $helper = (Resolve-Path "$PSScriptRoot/windows-ui.ps1").Path
    $receipt = (Resolve-Path $ReceiptFolder).Path
    $text = Join-Path $receipt $WizardLog
    $errors = "$text.err"
    $arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$helper`" -Mode install -Target `"$Installer`" -Output `"$receipt`""
    Write-Output 'Starting the visible installer in a separate process so the native desktop stays observable.'
    $driver = Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -PassThru -WindowStyle Hidden `
        -RedirectStandardOutput $text -RedirectStandardError $errors
    try {
        $ends = (Get-Date).AddMinutes(5)
        $captureAt = (Get-Date).AddSeconds(8)
        $captureNumber = 0
        while ((Get-Date) -lt $ends) {
            $driver.Refresh()
            if ($driver.HasExited) {
                Get-Content $text
                if ((Get-Item $errors).Length) { Get-Content $errors }
                if ($driver.ExitCode -ne 0) { throw "The visible installer driver exited with code $($driver.ExitCode)." }
                return
            }
            if ((Get-Date) -ge $captureAt) {
                $captureNumber++
                $picture = Join-Path $receipt "installer-while-waiting-$captureNumber.png"
                & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $helper -Mode screen -Target unused -Output $picture
                $captureAt = (Get-Date).AddSeconds(25)
            }
            Start-Sleep -Milliseconds 700
        }
        Get-Content $text
        if ((Get-Item $errors).Length) { Get-Content $errors }
        throw 'The signed installer remained open or blocked past the fixture wait. See the native screenshots.'
    } finally {
        $driver.Refresh()
        if (!$driver.HasExited) { Stop-Process -Id $driver.Id }
    }
}
