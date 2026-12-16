---
"@n-dx/core": patch
"@n-dx/llm-client": patch
---

`ndx init` in a terminal now works with the standalone executable on a machine without Node.js, and agent runs can use the `npm` of a Node.js found on `PATH`.

The animated `ndx init` ran its file work with `node` from `PATH` and `node -e` scripts. It now runs them with n-dx's own Node.js and a script file (`packages/core/init-subprocess.js`), so the standalone executable, which has no `node` beside it and does not run `-e`, gets through `init` instead of stopping with `spawn node ENOENT`.

The agent sandbox allowed reads of the Node.js install that runs n-dx. Under the standalone executable that is the executable itself, so a Node.js from nvm, Homebrew or volta was outside the sandbox and `npm test` failed to read its own files. The sandbox now also allows the install of the first `node` on `PATH`, resolved through symlinks.

The standalone build also works on Node.js 26, where a single executable's `import()` loads only built-in modules: the launcher now loads n-dx through the default module loader. `scripts/build-exe.mjs` runs the executable it built for this machine before saying done, and refuses an empty `--target=`.
