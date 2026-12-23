import type { Sample } from '../sample';

export const sample: Sample = {
  files: {
    'composer.json': '{ "name": "tea/shop", "autoload": { "psr-4": { "Tea\\\\": "src/" } } }\n',
    'src/Shelf.php': `<?php

declare(strict_types=1);

namespace Tea;

use function Tea\\Support\\sum;

/** Where the teas stand. There can be many. */
final class Shelf
{
    /** @var int[] */
    private array $tins = [];

    /** Puts one more on it. */
    public function add(int $tin): void
    {
        if ($tin === 0) {
            return;
        }
        $this->tins[] = $tin;
    }

    public function total(): int
    {
        return sum($this->tins);
    }
}
`,
    'src/Support/numbers.php': `<?php

namespace Tea\\Support;

const MOST = 20;

function sum(array $all): int
{
    return min(array_sum($all), MOST);
}
`,
    'public/index.php': `<?php

use Tea\\Shelf;

require __DIR__ . '/../vendor/autoload.php';

function start(): void
{
    $shelf = new Shelf();
    $shelf->add(3);
    echo $shelf->total();
}

start();
?>
<h1>Tea</h1>
`,
  },
  boxes: {
    'src/Shelf.php#Tea.Shelf': {
      kind: 'class',
      name: 'Shelf',
      doc: 'Where the teas stand.',
      exported: true,
      signature: 'final class Shelf',
    },
    'src/Shelf.php#Tea.Shelf.add': {
      kind: 'method',
      doc: 'Puts one more on it.',
      parentId: 'src/Shelf.php#Tea.Shelf',
      params: [{ name: '$tin', type: 'int' }],
      signature: 'public function add(int $tin): void',
    },
    'src/Shelf.php#Tea.Shelf.total': { kind: 'method', returns: 'int' },
    'src/Support/numbers.php#Tea.Support.MOST': { kind: 'value', signature: 'const MOST = 20' },
    'src/Support/numbers.php#Tea.Support.sum': { kind: 'function', name: 'sum' },
    'public/index.php#start': { kind: 'function', exported: true },
  },
  wires: [
    'public/index.php calls public/index.php#start',
    'public/index.php#start calls src/Shelf.php#Tea.Shelf.add',
    'public/index.php#start calls src/Shelf.php#Tea.Shelf.total',
    'public/index.php#start creates src/Shelf.php#Tea.Shelf',
    'src/Shelf.php#Tea.Shelf.total calls src/Support/numbers.php#Tea.Support.sum',
    'src/Support/numbers.php#Tea.Support.sum uses src/Support/numbers.php#Tea.Support.MOST',
  ],
  edit: { path: 'src/Shelf.php', from: '$tin === 0', to: '$tin < 2', touched: ['Shelf::add'] },
  half: { path: 'src/Shelf.php', from: 'if ($tin === 0) {', to: 'if ($tin === (' },
  parts: {
    id: 'src/Shelf.php#Tea.Shelf.add',
    are: ['input: Take tin', 'check: Stop if tin is 0', 'step: Add tin to tins'],
  },
  many: (i, others) => ({
    path: `src/Part${i % 40}/Thing${i}.php`,
    text: `<?php

namespace App\\Part${i % 40};

${others.map((n) => `use App\\Part${n % 40}\\Thing${n};`).join('\n')}

/** Thing number ${i}. */
class Thing${i} extends Base
{
    public function __construct(private string $id, protected int $count = 0)
    {
    }

    public static function make(int $count): static
    {
        $own = new self('a', $count);
        $seen = [];
        ${others.map((n) => `$t${n} = Thing${n}::make($count + 1);\n        $seen['a'] = $t${n}->grow(2);`).join('\n        ')}
        foreach ($seen as $name => $value) {
            echo "{$name} {$own->grow($value)}";
        }
        return $own;
    }

    public function grow(int $by): int
    {
        $this->count += $by;
        return $this->check();
    }

    private function check(): int
    {
        if ($this->count > 3) {
            return 0;
        }
        return $this->count;
    }
}
`,
  }),
};
