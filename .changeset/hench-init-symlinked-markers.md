---
"@n-dx/hench": patch
---

`hench init` no longer counts a symlinked `composer.json` or `package.json` as a language marker, so it picks the same guard defaults repository trust expects.

Before, `hench init` followed the link while repository trust did not, so a checkout whose `package.json` is a symlink beside a regular `composer.json` got the JavaScript guard and was then flagged by `ndx trust .` as a language mismatch.
