---
"@n-dx/lang-php": patch
---

With the PHP pack, a type hint naming a legacy class called `String`, `Object`, `Int` or another type keyword no longer dates the file as PHP 7 or later.

When the repository declares a class, interface or trait under a name PHP later reserved (PHP 5's `class String`, CakePHP 1.x's `class Object`), a hint such as `function f(String $s)` names that class, as it did in PHP 5, so it sets no version floor in any file. Such a file cannot run on PHP 7.0, so the floor it was given was not a lower bound. A repository that declares no such class still gets floor 7.0 from the same hint.
