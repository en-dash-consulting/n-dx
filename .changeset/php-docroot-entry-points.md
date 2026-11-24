---
"@n-dx/lang-kit": patch
---

`ndx analyze` now marks `www/index.php` and `public_html/index.php` as PHP entry points, as it already did for `public/`, `web/` and `htdocs/`.

The entry-point patterns are built from the same docroot list that PHP detection uses, so a docroot that makes a repository PHP also marks its front page an entry point.
