---
"@n-dx/sourcevision": patch
---

`sv analyze` keeps a hand-written JS or CSS file with one long line of non-ASCII text, such as a Chinese translation file, as `source` instead of marking it `generated`.

The minified-content check measured its 2,000-character line limit in bytes, so a line of about 700 CJK characters (over 2,000 UTF-8 bytes) counted as long. It now decodes the file's head as UTF-8 and counts characters. The inventory cache is rebuilt once, since the rule changed.
