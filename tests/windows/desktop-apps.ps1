# Builds the folders the Claude and ChatGPT desktop apps leave on a real Windows, with small stand-in
# programs that are on nobody's PATH, and has the app find, start and sign in to them.
# Everything is in a folder of its own that's removed afterwards.
#   ./tests/windows/desktop-apps.ps1
$ErrorActionPreference = 'Stop'

$place = Join-Path ([IO.Path]::GetTempPath()) "desktop apps $(Get-Random)"
$local = Join-Path $place 'Local'
$roaming = Join-Path $place 'Roaming'
# Every Windows has this compiler. It makes real programs, because the apps bring those and not scripts.
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'

function Make-Program($file, $version, $status, $statusCode) {
  New-Item -ItemType Directory -Force (Split-Path $file) | Out-Null
  $source = Join-Path $place 'program.cs'
  @"
using System;
using System.IO;
class Program {
  static int Main(string[] args) {
    string all = string.Join(" ", args);
    string signedIn = Environment.GetEnvironmentVariable("FAKE_SIGNED_IN") ?? "";
    if (all == "--version") { Console.WriteLine("$version"); return 0; }
    if (all == "auth login") { File.WriteAllText(signedIn, "yes"); Console.WriteLine("Signed in"); return 0; }
    if (all == "auth status" && File.Exists(signedIn)) { Console.WriteLine("{\"authMethod\": \"claude.ai\"}"); return 0; }
    if (all.EndsWith("status")) { Console.WriteLine("$status"); return $statusCode; }
    return 2;
  }
}
"@ | Set-Content $source
  & $compiler /nologo "/out:$file" $source
  if ($LASTEXITCODE -ne 0) { throw "The stand-in $file could not be made" }
}

try {
  New-Item -ItemType Directory -Force $place | Out-Null
  # Claude from the Store: an older and a newer version, and one that's still being downloaded.
  $claude = Join-Path $local 'Packages\Claude_pzs8sxrjxfjjc\LocalCache\Roaming\Claude\claude-code'
  Make-Program (Join-Path $claude '2.1.99\claude.exe') '2.1.99 (Claude Code)' '{\"authMethod\": \"none\"}' 1
  Make-Program (Join-Path $claude '2.1.355\claude.exe') '2.1.355 (Claude Code)' '{\"authMethod\": \"none\"}' 1
  New-Item -ItemType Directory -Force (Join-Path $claude '2.1.360') | Out-Null
  # ChatGPT: the newest copy can't be started, like the one inside the app itself.
  $codex = Join-Path $local 'OpenAI\Codex\bin'
  New-Item -ItemType Directory -Force (Join-Path $local 'Packages\OpenAI.Codex_2p2nqsd0c76g0\Settings') | Out-Null
  Make-Program (Join-Path $codex '11f0de\codex.exe') 'codex-cli 0.179.0' 'Not logged in' 1
  Start-Sleep -Seconds 1
  $locked = Join-Path $codex 'b94c2a\codex.exe'
  Make-Program $locked 'codex-cli 0.180.0' 'Not logged in' 1
  icacls $locked /deny "$($env:USERNAME):(X)" | Out-Null
  New-Item -ItemType Directory -Force $roaming | Out-Null

  $env:PRETEND_APPS = $place
  npx playwright test tests/e2e/desktop-apps.test.ts
  if ($LASTEXITCODE -ne 0) { throw 'The app did not find what the desktop apps brought along' }
} finally {
  Remove-Item Env:PRETEND_APPS -ErrorAction SilentlyContinue
  Remove-Item $place -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Host 'All good.'
