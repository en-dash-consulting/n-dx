---
"@n-dx/lang-php": patch
---

With the PHP pack, a `.htaccess` `RedirectMatch 403` or `<FilesMatch>` pattern that could take exponential or high-polynomial time to match is skipped with a notice naming its file and line, so it can no longer stall route analysis.

Two shapes are not compiled, because V8's regular expression engine can take minutes on a page name that almost matches them: a pattern that repeats a group holding a quantifier or an alternation, such as `^(a+)+$`, and one with more than three unbounded quantifiers in a row, such as `^.*.*.*.*x$`. Its rule is not applied, so the pages it would deny stay routes. Every other pattern applies as before.
