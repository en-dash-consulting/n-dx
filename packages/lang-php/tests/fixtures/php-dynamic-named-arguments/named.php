<?php
$kept = array_filter(callback: 'trim', array: $items);
$mapped = array_map(array: $a, callback: 'trim');
$chosen = array_filter(array: $a, callback: $f);
$out = preg_replace(subject: $s, pattern: '/x/e', replacement: $r);
$safe = preg_replace(subject: $s, replacement: $r, pattern: '/x/');
$sorted = usort($items, callback: [$this, 'compare']);
$mixed = array_reduce($items, initial: 0, callback: $reducer);
