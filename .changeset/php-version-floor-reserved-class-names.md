---
"@n-dx/lang-php": patch
---

With the PHP pack, a type hint naming a legacy class called `String`, `Object`, `Int` or another type keyword no longer dates the file as PHP 7 or later.

When the repository declares a class, interface or trait under a name PHP later reserved (PHP 5's `class String`, CakePHP 1.x's `class Object`), a hint such as `function f(String $s)` in the same application names that class, as it did in PHP 5, so it sets no version floor there. Such a file cannot run on PHP 7.0, so the floor it was given was not a lower bound. An application is the directory above a docroot such as `public/`, and files under none share the repository's root one, so a separate application in the same repository that declares no such class still gets floor 7.0 from the same hint. Each declaration is reported in a `[php-reserved-class-name]` notice with its file and line, so a lower floor can be traced to it.
