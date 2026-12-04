---
"@n-dx/core": patch
"@n-dx/rex": patch
---

Three more settings messages now give the `ndx config` command to run, not just a key and a file name.

- `ndx start`, when the dashboard token cannot be created: `ndx config web.auth false .`, and that it writes `.n-dx.local.json`.
- `ndx start`, when the port is taken and cannot be cleared: `ndx config web.port <N> .`.
- `rex verify`, when no test command is configured: `ndx config rex.test "<command>" .`.
