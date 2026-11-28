---
"@n-dx/lang-php": patch
---

With the PHP pack, reading the includes, guards and class references of a file that joins thousands of values with `.` in one expression no longer slows down with the square of its length.

Two patterns those reads use, the right operand of a short-circuit operator and the class after `instanceof`, are now matched from the operator. Matched from the whole expression, tree-sitter kept one pending match per enclosing expression of a long chain, so a 5,000-operand concatenation took about 6 s; it now takes well under a second. The version floor, legacy constructs and CLI entry points still read such a chain in time that grows with the square of its length, so a full analysis of a 5,000-operand chain still takes about 10 s.
