import type { Sample } from '../sample';

export const sample: Sample = {
  files: {
    'Start.ps1': `param([string]$Name = 'Sencha')

. "$PSScriptRoot/lib/Shelf.ps1"

function Start-Shop {
  $shelf = [Shelf]::new()
  $shelf.Add($Name)
  Write-Host (Get-Cups -Grams $shelf.Total())
}

Start-Shop
`,
    'lib/Shelf.ps1': `<#
.SYNOPSIS
How many cups come out of it. There can be many.
#>
function Get-Cups {
  param([Parameter(Mandatory)][int]$Grams)
  return $Grams / 2
}

# Where the teas stand.
class Shelf {
  [string[]]$Tins = @()

  [int] Total() { return $this.Tins.Count }

  # Puts one more on it.
  [void] Add([string]$tin) {
    if ($tin -eq '') {
      return
    }
    $this.Tins += $tin
  }
}
`,
  },
  boxes: {
    'Start.ps1#Start-Shop': { kind: 'function', exported: true },
    'lib/Shelf.ps1#Get-Cups': {
      kind: 'function',
      doc: 'How many cups come out of it.',
      params: [{ name: 'Grams', type: 'int' }],
      signature: 'function Get-Cups($Grams)',
    },
    'lib/Shelf.ps1#Shelf': { kind: 'class', doc: 'Where the teas stand.', signature: 'class Shelf' },
    'lib/Shelf.ps1#Shelf.Total': { kind: 'method', returns: 'int' },
    'lib/Shelf.ps1#Shelf.Add': {
      kind: 'method',
      name: 'Add',
      doc: 'Puts one more on it.',
      parentId: 'lib/Shelf.ps1#Shelf',
      signature: '[void] Add([string]$tin)',
    },
  },
  wires: [
    'Start.ps1 calls Start.ps1#Start-Shop',
    'Start.ps1#Start-Shop calls lib/Shelf.ps1#Get-Cups',
    'Start.ps1#Start-Shop calls lib/Shelf.ps1#Shelf.Add',
    'Start.ps1#Start-Shop calls lib/Shelf.ps1#Shelf.Total',
    'Start.ps1#Start-Shop creates lib/Shelf.ps1#Shelf',
  ],
  edit: { path: 'lib/Shelf.ps1', from: "$tin -eq ''", to: "$tin -eq 'a'", touched: ['Shelf.Add'] },
  half: { path: 'lib/Shelf.ps1', from: "if ($tin -eq '')", to: 'if ($tin -eq (' },
  parts: {
    id: 'lib/Shelf.ps1#Shelf.Add',
    are: ['input: Take tin', 'check: Stop if tin is ""', 'step: Add tin to tins'],
  },
  many: (i, others) => ({
    path: `part${i % 40}/Thing${i}.ps1`,
    text: `${others.map((n) => `. "$PSScriptRoot/../part${n % 40}/Thing${n}.ps1"`).join('\n')}

# Thing number ${i}.
class Thing${i} {
  [int]$Count
  [int] Grow([int]$by) { return $this.Check() + $by }
  [int] Check() { return $this.Count }
}
function New-Thing${i} {
  param([int]$count)
  $own = [Thing${i}]::new()
  $own.Count = $count + 1
  ${others.map((n) => `$own.Grow((New-Thing${n} -count 2))`).join('\n  ')}
  return $own
}
`,
  }),
};
