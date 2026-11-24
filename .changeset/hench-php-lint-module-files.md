---
"@n-dx/hench": patch
---

`ndx work` in a PHP project now runs `php -l` on each changed Drupal `.module` and `.install` file, so a syntax error in one fails the run.

Before, only `.php`, `.phtml` and `.inc` files were linted, although analysis reads `.module` and `.install` as PHP in a PHP repository. The check still runs only in a project detected as PHP and only when `php` is on PATH.
