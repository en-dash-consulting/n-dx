---
"@n-dx/lang-kit": patch
---

`ndx analyze` no longer warns that a `composer.json` field such as `"require": []` or `"autoload": {"psr-4": []}` is not an object.

PHP's `json_encode` writes an empty map as `[]`, and Composer accepts it, so the Composer reader now reads an empty array where an object belongs as an empty object. A non-empty array there is still a notice.
