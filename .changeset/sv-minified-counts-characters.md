---
"@n-dx/sourcevision": patch
---

`sv analyze` keeps hand-written JS or CSS as `source`, not `generated`, when its long line is a Chinese translation string or a spaced one-line data literal such as a country list.

The minified-content check measured its 2,000-character line limit in bytes, so a line of about 700 CJK characters (over 2,000 UTF-8 bytes) counted as long. It now decodes the file's head as UTF-8 and counts characters. The inventory cache is rebuilt once, since the rule changed.

A long line also has to look minified to count: spaces and tabs under 8% of it. A minifier strips every optional space, so real bundles and minified CSS sit near 2%, while a hand-written `["FR", "DE", …]` keeps its separators. A compact line with no spaces, such as pasted JSON, still counts.
