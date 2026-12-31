---
"@n-dx/graview": patch
"@n-dx/graview-face": patch
---

`ndx graview` and the product face now run on Graview 0.4.14, and the emitted `document.json` is in Graview's document format 2.

Action needed: a `graview` binary older than 0.3.0 (named by `graview.bin` or `NDX_GRAVIEW_BIN`, or found on `PATH`) refuses format 2; install `graview@0.4.14`. The product face now needs Node.js 22.22.0 or later.

`n-dx.graview.json` was rewritten by `graview migrate`: the titled views that were `lenses` are now `views.items`. The `npx` fallback (`graview.allowNpx`) pins `graview@0.4.14`. The face takes its router from `@graview/pages`, which mounts its own React Router since Graview 0.1.70, and no longer depends on `react-router-dom`.
