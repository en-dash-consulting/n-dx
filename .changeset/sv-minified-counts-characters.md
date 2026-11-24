---
"@n-dx/sourcevision": patch
---

`sv analyze` keeps a hand-written JS or CSS file as `source`, instead of marking it `generated`, when its long line is non-ASCII text under 2,000 characters, such as a line of a Chinese translation file.

The minified-content check measured its 2,000-character line limit in bytes, so a line of about 700 CJK characters (over 2,000 UTF-8 bytes) counted as long. It now decodes the file's head as UTF-8 and counts characters. The inventory cache is rebuilt once, since the rule changed.
