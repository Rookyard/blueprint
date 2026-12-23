<?php

declare(strict_types=1);

/** @return string[] */
function split_words(string $text): array
{
    preg_match_all("/[a-z0-9']+/", strtolower($text), $found);
    return $found[0];
}

/**
 * Every word and how often it's there, the most used first.
 *
 * @return array<string, int>
 */
function count_words(string $text): array
{
    $counts = array_count_values(split_words($text));
    ksort($counts);
    arsort($counts);
    return $counts;
}
