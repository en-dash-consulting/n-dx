---
"@n-dx/core": patch
---

A failed `ndx refresh` now restores `.sourcevision/tests.json` with the other analysis files, so the tests map no longer disagrees with the zones and imports it was rolled back to.

`tests.json` stays optional: a refresh does not fail when the tests-map step leaves no file, and a `tests.json` that did not exist before the refresh is handled like any other file the rollback did not capture. `dashboard-artifacts.json` now lists it among its inputs.
