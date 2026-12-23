<?php

declare(strict_types=1);

require __DIR__ . '/../src/words.php';

$first = array_slice(count_words('The boat, the tide and the boat'), 0, 2, true);
$right = $first === ['the' => 3, 'boat' => 2];
echo $right ? 'The most used word comes first' : 'The words are in the wrong order', PHP_EOL;
exit($right ? 0 : 1);
