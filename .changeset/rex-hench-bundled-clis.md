---
"@n-dx/rex": patch
"@n-dx/hench": patch
---

`rex` and `hench` commands start faster from an npm install: each CLI now loads from a single bundle instead of hundreds of separate modules.

The release bundles `dist/cli/index.js` and adds its shared chunks under `dist/bundle/`. The other `dist/` modules are unchanged, so importing `@n-dx/rex` or `@n-dx/hench` as a library works as before. Command behaviour and output are unchanged.
