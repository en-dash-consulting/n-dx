---
"@n-dx/hench": patch
---

Claude CLI agent runs are now denied abbreviated keychain reads such as `security find-generic -w` and `security f -w`, not only the full `security find-generic-password`.

`security` runs the first subcommand its word is a prefix of, so every prefix of `find-generic-password` reads the keychain. Each now gets its own deny rule. Claude's rules end at a word boundary, so `security find-certificate`, `find-key` and the other subcommands stay allowed. An option before the subcommand (`security -q …`) or an escaped spelling still gets past Claude's rules, so keep `security` out of `guard.allowedCommands` on Claude runs.
