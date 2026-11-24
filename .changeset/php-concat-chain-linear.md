---
"@n-dx/lang-php": patch
---

With the PHP pack, analyzing a file that joins thousands of values with `.` in one expression no longer slows down with the square of its length.

Two patterns the imports read, the right operand of a short-circuit operator and the class after `instanceof`, are now matched from the operator. Matched from the whole expression, tree-sitter kept one pending match per enclosing expression of a long chain, so a 5,000-operand concatenation took about 6 s; it now takes well under a second.
