import { describe, expect, it } from 'vitest';
import type { Part } from '../../shared';
import { boxesOf, readProject, wiresOf } from './testing';

const say = (parts: Part[], depth = 0): string[] =>
  parts.flatMap((part) => [
    `${'  '.repeat(depth)}${part.kind}: ${part.label}`,
    ...say(part.children, depth + 1),
  ]);

const app = {
  'Shop.ps1': `<#
.SYNOPSIS
Opens the shop.
#>
param([string]$Name = 'Sam', [switch]$Quiet)

using module ./Tins.psm1
Import-Module $PSScriptRoot/Teas.psm1 -Force
. (Join-Path $PSScriptRoot 'lib/Tools.ps1')

# Puts one more on the shelf. Twice.
function Add-Tea {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true, ValueFromPipeline)]
    [string]$Name,
    [int]$Grams = 3
  )
  process {
    if ($Grams -eq 0 -or -not $Name) { return }
    $tins = Get-Tin -Name $Name | Where-Object { $_.IsFull() } | Sort-Object Name
    foreach ($one in $tins) { Write-Host "Added $($one.Name)" }
    if (Test-Path $Name) { Save-Tin $tins -Path 'a.json' } else { throw "no such file" }
    $tins | ForEach-Object { Format-Tin $_ }
  }
}

$tin = [Tin]::Make()
$tin.Cups(2)
$Name | Add-Tea -Grams 3
`,
  'Teas.psm1': `# Finds a tin.
function Get-Tin([string]$Name) {
  [OutputType([Tin])]
  $all = Get-Content tins.json | ConvertFrom-Json
  return $all | Where-Object Name -eq $Name
}
function Save-Tin { param($Tin, $Path) $Tin | ConvertTo-Json -Depth 5 | Set-Content -Path $Path }
function script:Reset { do { Clear-Tin } until ($script:Count -gt 3) }
Export-ModuleMember -Function Get-Tin, Save-Tin
`,
  'Tins.psm1': `class Thing { [void] Drop() { } }
class Tin : Thing {
  [string]$Name
  [int]$Grams = 0
  Tin([string]$name) { $this.Name = $name }
  [int] Cups([int]$by) { return $this.Half() * $by }
  hidden [int] Half() { return $this.Grams / 2 }
  [bool] IsFull() { return $this.Grams -ge 100 }
  static [Tin] Make() { return [Tin]::new('a') }
}
enum Color { Red; Green }
`,
  'lib/Tools.ps1': `function Format-Tin($tin) { return "tin: $tin" }
`,
};

describe('PowerShell', () => {
  it('finds functions, classes and what they can do', async () => {
    expect(await boxesOf(app)).toEqual([
      'function Shop.ps1#Add-Tea',
      'function Teas.psm1#Get-Tin',
      'function Teas.psm1#Save-Tin',
      'function Teas.psm1#Reset',
      'class Tins.psm1#Thing',
      'method Tins.psm1#Thing.Drop',
      'class Tins.psm1#Tin',
      'method Tins.psm1#Tin.Tin',
      'method Tins.psm1#Tin.Cups',
      'method Tins.psm1#Tin.Half',
      'method Tins.psm1#Tin.IsFull',
      'method Tins.psm1#Tin.Make',
      'type Tins.psm1#Color',
      'function lib/Tools.ps1#Format-Tin',
    ]);
  });
  it('follows calls through modules, dots, pipes and classes', async () => {
    expect(await wiresOf(app)).toEqual([
      'Shop.ps1 calls Shop.ps1#Add-Tea',
      'Shop.ps1 calls Tins.psm1#Tin.Cups',
      'Shop.ps1 calls Tins.psm1#Tin.Make',
      'Shop.ps1#Add-Tea calls Teas.psm1#Get-Tin',
      'Shop.ps1#Add-Tea calls Teas.psm1#Save-Tin',
      'Shop.ps1#Add-Tea calls Tins.psm1#Tin.IsFull ?',
      'Shop.ps1#Add-Tea calls lib/Tools.ps1#Format-Tin',
      'Tins.psm1#Tin extends Tins.psm1#Thing',
      'Tins.psm1#Tin.Cups calls Tins.psm1#Tin.Half',
      'Tins.psm1#Tin.Make creates Tins.psm1#Tin',
    ]);
  });
  it('says what a function does', async () => {
    const { service } = readProject(app);
    expect((await service.get()).symbols['Shop.ps1#Add-Tea']).toMatchObject({
      doc: 'Puts one more on the shelf.',
      params: [
        { name: 'Name', type: 'string' },
        { name: 'Grams', type: 'int', optional: true },
      ],
      signature: 'function Add-Tea($Name, $Grams)',
    });
    expect(say(await service.parts('Shop.ps1#Add-Tea'))).toEqual([
      'input: Take name and grams',
      "check: Stop if grams is 0 or there's no name",
      'step: Sort tin that fit as tins',
      'loop: For each one',
      '  step: Print a message',
      'choice: Depending on whether name is there',
      '  choice: If name is there, save the tin',
      '  choice: Otherwise, stop with an error',
      'loop: Go through tins',
      '  step: Format the tin',
    ]);
    expect(say(await service.parts('Teas.psm1#Save-Tin'))).toEqual([
      'input: Take tin and path',
      'step: Write the path',
    ]);
    expect(say(await service.parts('Teas.psm1#Reset'))).toEqual([
      'loop: Repeat while count is 3 or less',
      '  step: Clear the tin',
    ]);
  });
  it('makes no wire when it is only a guess, or comes with the system', async () => {
    const wires = await wiresOf({
      'a.ps1': `function Start-It($x) { $x.Render(); Get-ChildItem . ; & $x; git status; 'Stop-It' }
function Test-Both { Same-Name }
`,
      'b.ps1':
        'class B { [void] Render() { } }\nclass C { [void] Render() { } }\nfunction Stop-It { }\nfunction Same-Name { }\nfunction git { }\n',
      'c.ps1': 'function Same-Name { }\n',
    });
    expect(wires).toEqual([]);
  });
  it('reads what the grammar stumbles over', async () => {
    const graph = await readProject({
      'a.Tests.ps1': `BeforeAll { . $PSScriptRoot/../a.ps1 }
Describe 'it' {
  It 'is empty' {
  }
  It 'does' { Mock Get-It { }; $on = {}; 'ab' -replace "b$", 'c' }
  function Get-One { param([int]$a) if ($a) { 1 } else {} }
}
switch ($a) { 'a' { 1 } default { 2 } }
`,
    }).service.get();
    expect(graph.files['a.Tests.ps1']?.problem).toBeUndefined();
    expect(Object.keys(graph.symbols)).toEqual(['a.Tests.ps1#Get-One']);
  });
});
