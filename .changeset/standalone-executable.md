---
"@n-dx/core": patch
---

`ndx` can run as a single standalone executable with Node.js built in, and `ndx which`, `ndx init` and the update notice now recognize that install.

Build one with `pnpm build:exe` (or `node scripts/build-exe.mjs --target=all`); the Standalone executables workflow builds and smoke-tests every platform on its own runner. The executable unpacks its runtime once per version into a per-user cache (`NDX_EXE_CACHE` overrides it) and also runs n-dx's own child scripts, so every subcommand, the dashboard and both MCP servers work from the one file.

Running from it, `ndx which` reports `standalone executable`, the update notice links to the release downloads instead of suggesting `npm i -g`, and `ndx init` writes `ndx` rather than `n-dx` into `.mcp.json` when the project does not name a command, because the executable is one file under one name. See docs/guide/standalone-executable.md.

On Windows the build removes `node.exe`'s own Authenticode signature before adding n-dx, so the finished `ndx.exe` can be signed with `signtool`; left in place, the injected payload corrupted that signature and `signtool` refused the file. n-dx Desktop carries this executable inside the app, so the app needs neither Node.js nor n-dx installed.

On macOS and Linux the executable refuses to run from a runtime cache that another user owns or that others can write to, and creates its cache readable by you alone, so an `NDX_EXE_CACHE` pointed at a shared directory such as `/tmp` cannot be used to run someone else's code as you. Point it at a directory only you can write.
