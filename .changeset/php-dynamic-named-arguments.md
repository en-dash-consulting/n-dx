---
"@n-dx/lang-php": patch
---

With the PHP pack, dynamic-code findings read PHP 8 named arguments by name, so `array_filter(callback: 'trim', array: $items)` is no longer reported as a dispatch site.

The callback of `call_user_func`, `array_map`, `array_filter`, `usort` and the other callback built-ins, and the pattern and replacement of `preg_replace`, the assertion of `assert` and the code of `create_function`, are found by their parameter name when the call names them, wherever they are written. A positional argument before the first named one keeps its position. Before, `preg_replace(subject: $s, pattern: '/x/e', replacement: $r)` was missed and a named static callback written after a variable was reported.
