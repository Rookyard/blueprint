# Installs what `npm run dist:win` made and checks the result, or takes it off and checks that.
# Meant for a throwaway computer such as GitHub's. On your own PC it replaces the installed copy.
#   ./tests/windows/installer.ps1 -Install
#   ./tests/windows/installer.ps1 -Uninstall
param([switch]$Install, [switch]$Uninstall)
$ErrorActionPreference = 'Stop'

$package = Get-Content (Join-Path $PSScriptRoot '../../package.json') -Raw | ConvertFrom-Json
$name = $package.productName
$folder = Join-Path $env:LOCALAPPDATA "Programs/$name"
$program = Join-Path $folder "$name.exe"
$data = Join-Path $env:APPDATA $name
$keepsake = Join-Path $data 'keepsake.txt'
$stranger = Join-Path $folder 'not-ours.txt'
$shortcuts = @(
  (Join-Path ([Environment]::GetFolderPath('Desktop')) "$name.lnk"),
  (Join-Path ([Environment]::GetFolderPath('Programs')) "$name.lnk")
)
$list = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\*'

function Check($ok, $what) {
  if (-not $ok) { throw "Not right: $what" }
  Write-Host "  $what"
}
function Listed($hive) {
  Get-ItemProperty "${hive}:\$list" -ErrorAction SilentlyContinue |
    Where-Object { $_.PSObject.Properties['DisplayName'] -and $_.DisplayName -eq $name }
}

if ($Install) {
  $setup = Get-ChildItem (Join-Path $PSScriptRoot '../../release') -Filter "$name-Setup-*.exe" | Select-Object -First 1
  Check $setup "there is an installer ($([math]::Round($setup.Length / 1MB)) MB)"
  $run = Start-Process $setup.FullName -ArgumentList '/S' -Wait -PassThru
  Check ($run.ExitCode -eq 0) 'the installer finished'
  Check (Test-Path $program) "the program is in $folder"
  Check ((Get-Item $program).VersionInfo.ProductName -eq $name) 'the program knows its name'
  Check ((Get-Item $program).VersionInfo.ProductVersion -like "$($package.version)*") "it is version $($package.version)"
  foreach ($shortcut in $shortcuts) { Check (Test-Path $shortcut) "shortcut: $shortcut" }
  $entry = Listed 'HKCU'
  Check $entry 'Windows Settings lists it for this person'
  Check (-not (Listed 'HKLM')) 'and for nobody else'
  Check ($entry.DisplayVersion -eq $package.version) 'with the right version'
  if ($env:GITHUB_ENV) { "BLUEPRINT_EXE=$program" | Out-File $env:GITHUB_ENV -Append -Encoding utf8 }
}

if ($Uninstall) {
  # Something of the person's own in each place. Both must still be there afterwards.
  New-Item -ItemType Directory -Force $data | Out-Null
  'mine' | Set-Content $keepsake
  'mine' | Set-Content $stranger
  Start-Process (Join-Path $folder "Uninstall $name.exe") -ArgumentList '/S' -Wait
  # The uninstaller goes on from a copy of itself, so wait for the result and not for the program.
  $late = (Get-Date).AddSeconds(90)
  while ((Listed 'HKCU') -and (Get-Date) -lt $late) { Start-Sleep -Milliseconds 500 }
  Start-Sleep -Seconds 1
  Check (-not (Listed 'HKCU')) 'Windows Settings no longer lists it'
  Check (-not (Test-Path $program)) 'the program is gone'
  Check (((Get-ChildItem $folder -Force).Name -join ',') -eq 'not-ours.txt') "only the person's own file is left in the folder"
  foreach ($shortcut in $shortcuts) { Check (-not (Test-Path $shortcut)) "gone: $shortcut" }
  Check (Test-Path $keepsake) 'settings and timeline were kept'
  Remove-Item $keepsake, $stranger
  Remove-Item $folder
}
Write-Host 'All good.'
