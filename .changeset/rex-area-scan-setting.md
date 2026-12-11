---
"@n-dx/web": patch
---

Settings › Workflow has a `Scan code for areas` setting (`rex.areaScan`) that chooses whether the Plan scan lists areas for review before adding them or adds them at once.

The default is `propose`: the scan lists what it found, you untick any area you do not want, and only the rest are added. `write` adds every area the scan found without asking. Either way, areas the map already has are skipped. The setting is saved to the `rex` section of `.n-dx.json`; a value that is neither is ignored with a warning on the settings page.
