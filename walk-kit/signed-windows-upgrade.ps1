$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
    throw 'This check requires a disposable hosted runner.'
}
$app = Join-Path $env:LOCALAPPDATA 'Programs\BroCrew\BroCrew.exe'
$version = (Get-Item $app).VersionInfo.ProductVersion
Set-Content out/installed-before-version.txt $version
if ($version -notmatch '^0\.2\.94(\.0)?$') { throw 'The signed upgrade expected 0.2.94.' }
$installer = Get-ChildItem signed-download -Recurse -Filter 'BroCrew-Setup-0.2.106-x64.exe' | Select-Object -First 1
$digest = (Get-FileHash $installer.FullName -Algorithm SHA256).Hash.ToLower()
Set-Content out/installer-sha256.txt $digest
if ($digest -ne $env:SIGNED_SHA256) { throw 'The signed installer checksum differs from the release receipt.' }
function Test-ArtifactSignature($path) {
    $signature = Get-AuthenticodeSignature $path
    $entry = [pscustomobject]@{
        file = Split-Path $path -Leaf
        status = [string]$signature.Status
        publisher = $signature.SignerCertificate.Subject
        timestamped = $null -ne $signature.TimeStamperCertificate
    }
    $entry | ConvertTo-Json -Compress | Add-Content out/signatures.jsonl
    if ($signature.Status -ne 'Valid' -or !$entry.timestamped) { throw "Missing valid timestamped signature on $path." }
}
Test-ArtifactSignature $installer.FullName
Set-Content -Path $installer.FullName -Stream Zone.Identifier -Value '[ZoneTransfer]','ZoneId=3'
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File walk-kit/windows-ui.ps1 -Mode install -Target $installer.FullName -Output (Resolve-Path out) |
    Tee-Object -FilePath out/signed-upgrade-wizard-text.txt
if ($LASTEXITCODE -ne 0) { throw 'The signed upgrade installer did not finish.' }
Test-ArtifactSignature $app
$fixtureHome = Join-Path $env:RUNNER_TEMP 'fictional-walk-home'
$env:HOME = $fixtureHome
$env:USERPROFILE = $fixtureHome
$env:APPDATA = Join-Path $fixtureHome 'AppData\Roaming'
$env:LOCALAPPDATA = Join-Path $fixtureHome 'AppData\Local'
$workspace = Join-Path $env:APPDATA '@brobot2\desktop'
$env:BROCREW_SKIP_UPDATE_CHECK = '1'
$env:NODE_USE_ENV_PROXY = '1'
$env:NODE_EXTRA_CA_CERTS = (Resolve-Path 'certs/ca.pem').Path
$env:SSL_CERT_FILE = $env:NODE_EXTRA_CA_CERTS
$env:HTTPS_PROXY = 'http://127.0.0.1:8765'
$env:HTTP_PROXY = $env:HTTPS_PROXY
$env:NO_PROXY = '127.0.0.1,localhost'
Start-Process $app -ArgumentList '--remote-debugging-port=9222', ('--user-data-dir="' + $workspace + '"')
Start-Sleep -Seconds 12
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File walk-kit/windows-ui.ps1 -Mode screen -Target unused -Output "$PWD/out/signed-upgrade-first-native.png"
node walk-kit/signed-upgrade.mjs verify
if ($LASTEXITCODE -ne 0) { throw 'The signed app did not reopen the populated workspace.' }
