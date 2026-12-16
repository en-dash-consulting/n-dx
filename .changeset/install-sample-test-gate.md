---
"@n-dx/core": patch
---

`ndx install-sample` gives the full test gate a test for the sample app, so `ndx work --auto` and the dashboard's Start no longer fail the gate on a project with no test command.

The sample now ships `sample-app/app.test.mjs`, a smoke test of `app.js`. When the project has no test command of its own (none configured, and no `package.json`, `Makefile`, `go.mod` or similar), install-sample sets `hench.fullTestCommand` to `node --test sample-app/app.test.mjs` in the machine-local config file (`.n-dx.local.json`, or `.ndx/config.local.json`), which repository trust leaves in place. `ndx destroy-sample` removes the setting while it is still the sample's. A project that has its own tests is left alone.
