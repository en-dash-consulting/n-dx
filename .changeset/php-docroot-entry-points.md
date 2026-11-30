---
"@n-dx/lang-kit": patch
---

`ndx analyze` now marks `index.php` in a top-level `www/`, `public_html/`, `httpdocs/` or `*_htdocs/` folder as a PHP entry point, as it already did for `public/`, `web/` and `htdocs/`.

The entry-point patterns and lang-php's docroot routes now read one docroot rule (`PHP_DOCROOT_DIRECTORIES`, Plesk's `httpdocs`, and a prefixed `htdocs` such as `default_htdocs`), so a top-level docroot that gets routes also gets its front page marked an entry point. PHP detection is wider than that rule: an `index.php` in any direct child folder (osCommerce's `catalog/`, say) still marks a repository PHP without making that file an entry point.
