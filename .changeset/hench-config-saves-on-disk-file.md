---
"@n-dx/hench": patch
---

`hench config <key> <value>` and `hench config --interactive` now change only that key in `.hench/config.json`, no longer copying `.n-dx.json` or `.n-dx.local.json` `hench` overrides into it.

The command used to save the merged configuration, so a project or machine-local override (for example `hench.guard`) landed in the repository's file, and deleting the override no longer undid it. When an override still sets the key you changed, the command now prints a note naming that file.

Action needed: if an earlier `hench config` write already copied an override into `.hench/config.json`, remove that key from the file by hand.
