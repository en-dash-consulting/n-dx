---
"@n-dx/lang-kit": patch
"@n-dx/sourcevision": patch
---

`ndx analyze` on a PHP repository now inventories a `cache/` directory whose PHP sits one folder down, and skips every `vendor/` when the repository root has a `composer.json`.

Before, `includes/cache/drivers/file.php` was dropped because `includes/cache/` held no `.php` file directly, and a Composer app's `public/vendor/` (Laravel's published package assets) was inventoried as JavaScript source. A Symfony environment cache (`app/cache/prod/`, `dev/`, `test/`) and a Twig or Doctrine file cache (`cache/3f/3f2a….php`, under two-hex-digit folders) are still skipped, `tmp/` is still kept only by a `.php` file directly inside it, and a `vendor/` in a repository with no `composer.json` at its root or beside it is still inventoried.
