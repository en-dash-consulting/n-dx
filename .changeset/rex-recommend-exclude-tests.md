---
"@n-dx/rex": patch
---

`rex recommend --exclude-tests` skips the tests map's findings (untested source, redundant tests, tier coverage); plain `rex recommend` still lists them.

The new untested findings from `ndx analyze` appear in recommendations with category `tests`. `ndx self-heal` passes `--exclude-tests` so it does not act on them; the flag is independent of `--exclude-structural` and prints how many findings it excluded.
