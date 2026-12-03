---
"@n-dx/lang-php": patch
"@n-dx/lang-kit": patch
---

With the PHP pack, the `[php-host-include]` tenant config-source notice now says when its list was cut at 50 files, and how many files the include matched.

Before, a host-selected include over more than 50 per-tenant config files marked only the first 50 as config sources and the notice reported 50 with no sign of the cut, so the tenant count looked smaller than it was. The notice now reads, for example, `50 files … are tenant config sources (cut at 50 of the 80 files an include matched)`. `WrittenImport` gains an optional `candidatesTotal`, set when a pack cut `candidates` to its cap.
