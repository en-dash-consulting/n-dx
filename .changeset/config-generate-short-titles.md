---
"@n-dx/core": patch
---

`ndx config rex.generateShortTitles false` turns off the short titles rex has the model write; the setting is on by default and accepts only `true` or `false`.

`ndx config rex.generateShortTitles` reports `true` while the key is unset. Setting any rex key now prints a note when the project config (`.n-dx.json`, where the dashboard saves rex settings) holds a different value for it, since that one wins over rex's own config file.
