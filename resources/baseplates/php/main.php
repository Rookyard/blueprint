<?php

declare(strict_types=1);

require __DIR__ . '/src/words.php';

function report(string $text): string
{
    $lines = [];
    foreach (array_slice(count_words($text), 0, 3, true) as $word => $count) {
        $lines[] = sprintf('%-12s %d', $word, $count);
    }
    return implode(PHP_EOL, $lines);
}

$given = implode(' ', array_slice($argv, 1));
echo report($given !== '' ? $given : 'The boat, the tide and the boat'), PHP_EOL;
