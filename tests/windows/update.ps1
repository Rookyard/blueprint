# Installs one version, lets the installed app update itself to another one from this computer, and takes
# it off again. Meant for a throwaway computer such as GitHub's: it uses the real settings folder.
# Both folders are what `npm run dist:win` left in release/: an installer and latest.yml.
#   ./tests/windows/update.ps1 -Old release-old -New release
# It goes on after a failure, so one run tells as much as possible, and says at the end what was wrong.
param([Parameter(Mandatory)][string]$Old, [Parameter(Mandatory)][string]$New)
$ErrorActionPreference = 'Stop'
# A test that fails is counted below, not a reason to stop.
$PSNativeCommandUseErrorActionPreference = $false

$root = Resolve-Path (Join-Path $PSScriptRoot '../..')
$name = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).productName
$folder = Join-Path $env:LOCALAPPDATA "Programs/$name"
$program = Join-Path $folder "$name.exe"
$data = Join-Path $env:APPDATA $name
$downloads = Join-Path $env:LOCALAPPDATA "$($name.ToLower())-updater"
$list = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
$wrong = @()

function Check($ok, $what) {
  if ($ok) { Write-Host "  $what" } else { Write-Host "  NOT RIGHT: $what"; $script:wrong += $what }
}
function VersionIn($where) {
  $line = Select-String -Path (Join-Path $where 'latest.yml') -Pattern '^version: (.+)$' | Select-Object -First 1
  $line.Matches[0].Groups[1].Value.Trim()
}
function Listed() {
  Get-ItemProperty $list -ErrorAction SilentlyContinue |
    Where-Object { $_.PSObject.Properties['DisplayName'] -and $_.DisplayName -eq $name }
}
function Show($title, $file) {
  Write-Host "`n--- $title"
  if (Test-Path $file) { Get-Content $file -Tail 80 } else { Write-Host '(not there)' }
}

$before = VersionIn $Old
$after = VersionIn $New
Write-Host "From $before to $after"
if (Test-Path $data) { Remove-Item $data -Recurse -Force }
$setup = Get-ChildItem $Old -Filter "$name-Setup-*.exe" | Select-Object -First 1
$run = Start-Process $setup.FullName -ArgumentList '/S' -Wait -PassThru
Check ($run.ExitCode -eq 0) 'the old version is installed'
Check ((Get-Item $program).VersionInfo.ProductVersion -like "$before*") "it is $before"
Check (-not (Test-Path (Join-Path $downloads 'installer.exe'))) 'the installer kept no copy of itself'

$env:BLUEPRINT_EXE = $program
$env:BLUEPRINT_UPDATE_TO = (Resolve-Path $New).Path
# Out-Host, or the whole story would become part of what a function here returns.
Push-Location $root
npx playwright test tests/e2e/updating.test.ts | Out-Host
Check ($LASTEXITCODE -eq 0) 'the app updated itself'
Pop-Location
Remove-Item Env:BLUEPRINT_UPDATE_TO

$now = (Get-Item $program -ErrorAction SilentlyContinue).VersionInfo.ProductVersion
Check ($now -like "$after*") "the program is $after (it says $now)"
$entries = @(Listed)
Check ($entries.Count -eq 1) "Windows Settings lists it once ($($entries.Count))"
Check ($entries[0].DisplayVersion -eq $after) "as $after (it says $($entries[0].DisplayVersion))"

Show 'What the updater said' (Join-Path $data 'updates.log')
Show 'What it remembers' (Join-Path $data 'data/updates.json')
Write-Host "`n--- Programs still running"
Get-Process | Where-Object { $_.ProcessName -like "*$name*" -or $_.ProcessName -like 'Un_*' } |
  Format-Table ProcessName, Id, StartTime | Out-Host
Write-Host '--- Downloads'
Get-ChildItem $downloads -Recurse -File -ErrorAction SilentlyContinue |
  ForEach-Object { Write-Host "$([math]::Round($_.Length / 1MB)) MB  $($_.FullName)" }

Get-Process $name -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
try { & (Join-Path $PSScriptRoot 'installer.ps1') -Uninstall }
catch { Check $false "taking it off: $_" }
Check (-not (Test-Path $downloads)) 'the downloads are gone too'

if ($wrong) {
  Write-Host "`nNot right:"
  $wrong | ForEach-Object { Write-Host "  $_" }
  exit 1
}
Write-Host "`nAll good."
