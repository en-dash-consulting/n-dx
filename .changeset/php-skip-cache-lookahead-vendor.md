---
"@n-dx/lang-kit": patch
"@n-dx/sourcevision": patch
---

`ndx analyze` on a PHP repository now inventories a `cache/` directory whose PHP sits one folder down, and skips a docroot's `vendor/` (such as `public/vendor/`) when the repository root has a `composer.json`.

Before, `includes/cache/drivers/file.php` was dropped because `includes/cache/` held no `.php` file directly, and a Composer app's `public/vendor/` (Laravel's published package assets) was inventoried as JavaScript source. A Symfony environment cache is still skipped, recognised by its compiled container rather than its name, so a custom environment such as `app/cache/staging/` is skipped like `prod/` and `dev/`; so is a Twig or Doctrine file cache (`cache/3f/3f2a….php`). Both are skipped inside a `cache/` that is kept for its own source too. `tmp/` is still kept only by a `.php` file directly inside it. Any other `vendor/` with no `composer.json` beside it is still inventoried, including Laravel's published view and translation overrides in `resources/views/vendor/` and `lang/vendor/`, and a hand-copied library in a repository with no `composer.json`.
